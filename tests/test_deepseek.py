"""DeepSeek study workflow: mocked upstream calls, local records and HTTP guards."""
from __future__ import annotations

import http.client
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deepseek_service as service
from server import LearningServer


PROMPT = "Read an integer n and output twice its value."
INITIAL = "def solve(n):\n    pass\n"
ANSWER = "def solve(n):\n    return n * 2\n"


class ServiceTests(unittest.TestCase):
    def test_interactive_set_key_hides_input(self):
        secret = "sk-test-interactive-only"
        output = io.StringIO()
        with mock.patch.object(sys, "argv", ["deepseek_service", "set-key"]), \
             mock.patch.object(sys.stdin, "isatty", return_value=True), \
             mock.patch.object(service.getpass, "getpass", return_value=secret) as prompt, \
             mock.patch.object(service, "store_api_key") as store, \
             mock.patch("sys.stdout", output):
            self.assertEqual(service.main(), 0)
        prompt.assert_called_once()
        store.assert_called_once_with(secret)
        self.assertNotIn(secret, output.getvalue())

    def test_translate_hint_and_correct_record(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                       "DEEPSEEK_API_KEY": "sk-test-only"}):
            def model(system, data, *, review=False, max_tokens=None):
                if review:
                    return {"verdict": "correct", "explanation": "所有整数都返回两倍。",
                            "issues": [], "suggestions": ["可再测试负数。"]}
                if "翻译" in system:
                    return {"translation": "读取整数 n，输出它的两倍。"}
                return {"hint": "先确定输出与 n 的关系。"}
            with mock.patch.object(service, "_model_json", side_effect=model):
                self.assertIn("两倍", service.translate_problem({"english_prompt": PROMPT,
                                                               "language": "python"})["translation"])
                self.assertIn("关系", service.hint_for_problem({"english_prompt": PROMPT,
                                                               "language": "python", "level": 1})["hint"])
                payload = {"english_prompt": PROMPT, "initial_code": INITIAL,
                           "answer_code": ANSWER, "language": "python"}
                reviewed = service.evaluate_answer(payload)
                self.assertEqual(reviewed["verdict"], "correct")
                self.assertEqual(reviewed["translation"], "读取整数 n，输出它的两倍。")
                record_id = reviewed["saved_id"]
                record = service.get_solved(record_id)
                self.assertEqual((record["english_prompt"], record["initial_code"],
                                  record["answer_code"], record["verdict"]),
                                 (PROMPT, INITIAL, ANSWER, "ai_correct"))
                self.assertEqual(service.list_solved()["total"], 1)
                self.assertEqual(service.evaluate_answer(payload)["saved_id"], record_id)
                self.assertEqual(service.list_solved()["total"], 1)

    def test_uncertain_and_invalid_verdict_never_save(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                       "DEEPSEEK_API_KEY": "sk-test-only"}):
            payload = {"english_prompt": PROMPT, "translation": "读取 n。",
                       "initial_code": INITIAL, "answer_code": ANSWER,
                       "language": "python"}
            with mock.patch.object(service, "_model_json", return_value={
                    "verdict": "uncertain", "explanation": "题目缺少约束。", "issues": [],
                    "suggestions": []}):
                self.assertNotIn("saved_id", service.evaluate_answer(payload))
            with mock.patch.object(service, "_model_json", return_value={
                    "verdict": "banana", "explanation": "?", "issues": [],
                    "suggestions": []}):
                with self.assertRaises(service.DeepSeekError):
                    service.evaluate_answer(payload)
            self.assertEqual(service.list_solved()["total"], 0)

    def test_function_mode_and_original_prompt_are_preserved(self):
        original = "\n  Read n and return twice its value.  \n"
        payload = {"english_prompt": original, "translation": "返回 n 的两倍。",
                   "initial_code": INITIAL, "answer_code": ANSWER,
                   "language": "python", "execution_mode": "function"}
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                       "DEEPSEEK_API_KEY": "sk-test-only"}):
            with mock.patch.object(service, "_model_json", return_value={
                    "verdict": "correct", "explanation": "函数返回两倍。",
                    "issues": [], "suggestions": []}) as model:
                result = service.evaluate_answer(payload)
            self.assertEqual(model.call_args.args[1]["english_prompt"], original)
            self.assertEqual(model.call_args.args[1]["execution_mode"], "function")
            self.assertEqual(result["execution_mode"], "function")
            saved = service.get_solved(result["saved_id"])
            self.assertEqual(saved["english_prompt"], original)
            self.assertEqual(saved["execution_mode"], "function")
            with self.assertRaises(service.DeepSeekError) as context:
                service.evaluate_answer({**payload, "language": "go"})
            self.assertEqual(context.exception.status, 400)

    def test_review_with_project_files_keeps_tests(self):
        test_code = "from main import solve\nassert solve(2) == 4\n"
        payload = {"english_prompt": PROMPT, "translation": "返回 n 的两倍。",
                   "initial_code": INITIAL, "answer_code": ANSWER, "language": "python",
                   "test_code": test_code,
                   "files": [{"name": "main.py", "content": ANSWER},
                             {"name": "main_test.py", "content": test_code}]}
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                          "DEEPSEEK_API_KEY": "sk-test-only"}):
            with mock.patch.object(service, "_model_json", return_value={
                    "verdict": "correct", "explanation": "返回两倍。", "issues": [],
                    "suggestions": []}) as model:
                result = service.evaluate_answer(payload)
            sent = model.call_args.args[1]
            self.assertEqual(sent["files"][1]["content"], test_code)
            self.assertEqual(sent["files"][1]["name"], "main_test.py")
            self.assertNotIn("test_code", sent)
            self.assertNotIn("answer_code", sent)
            self.assertNotIn("initial_code", sent)
            record = service.get_solved(result["saved_id"])
            self.assertEqual(record["test_code"], test_code)
            self.assertEqual([item["name"] for item in record["files"]],
                             ["main.py", "main_test.py"])

    def test_normalizes_and_limits_review_output(self):
        payload = {"english_prompt": PROMPT, "translation": "读取 n。",
                   "answer_code": ANSWER, "language": "python",
                   "execution_mode": "function"}
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory}):
            with mock.patch.object(service, "_model_json", return_value={
                    "verdict": " PASS ",
                    "explanation": "```json\n正确\n```",
                    "issues": "- 边界一\n- 边界二\n- 边界一\n- 三\n- 四\n- 五",
                    "suggestions": "可以用更简单的写法；注意负数",
                    "counterexample": ""}):
                result = service.evaluate_answer(payload)
        self.assertEqual(result["verdict"], "correct")
        self.assertEqual(result["explanation"], "正确")
        self.assertEqual(result["issues"], ["边界一", "边界二", "三", "四"])
        self.assertEqual(result["suggestions"], ["可以用更简单的写法", "注意负数"])
        self.assertEqual(result["counterexample"], "")

    def test_normalizes_fenced_hint(self):
        with mock.patch.object(service, "_model_json",
                               return_value={"hint": "```\n先处理空输入\n```"}):
            self.assertEqual(service.hint_for_problem(
                {"english_prompt": PROMPT, "level": 1})["hint"], "先处理空输入")

    def test_answer_question_with_context(self):
        with mock.patch.object(service, "_model_json",
                               return_value={"answer": "用 f-string 更直观。"}) as model:
            result = service.answer_question({
                "question": " 这里为什么用 f-string？ ",
                "context": {"code": "x = 1", "prompt": "P", "title": "T", "route": "#ai",
                            "language": "python", "file": "main.py", "ignored": "x"}})
        self.assertEqual(result["answer"], "用 f-string 更直观。")
        data = model.call_args.args[1]
        self.assertEqual(data["question"], "这里为什么用 f-string？")
        self.assertEqual(data["context"]["code"], "x = 1")
        self.assertEqual(data["context"]["file"], "main.py")
        self.assertNotIn("ignored", data["context"])
        with mock.patch.object(service, "_model_json", return_value={"answer": "好"}) as bare:
            service.answer_question({"question": "hi"})
        self.assertNotIn("context", bare.call_args.args[1])
        with self.assertRaises(service.DeepSeekError):
            service.answer_question({"question": "hi", "context": "not an object"})

    def test_solve_problem_returns_clean_code(self):
        with mock.patch.object(service, "_model_json", return_value={
                "code": "```python\ndef solve(n):\n    return n * 2\n```",
                "explanation": "把输入乘以二。"}) as model:
            result = service.solve_problem({
                "english_prompt": PROMPT, "translation": "读取 n。",
                "initial_code": INITIAL, "current_code": "def solve(n):\n    pass\n",
                "language": "python", "execution_mode": "function",
                "solution_file": "main.py"})
        self.assertEqual(result["code"], "def solve(n):\n    return n * 2")
        self.assertEqual(result["explanation"], "把输入乘以二。")
        self.assertEqual(result["file"], "main.py")
        data = model.call_args.args[1]
        self.assertEqual((data["starter_code"], data["current_code"], data["solution_file"]),
                         (INITIAL, "def solve(n):\n    pass\n", "main.py"))
        with mock.patch.object(service, "_model_json", return_value={"code": " ``` "}):
            with self.assertRaises(service.DeepSeekError):
                service.solve_problem({"english_prompt": PROMPT, "language": "python"})
        with self.assertRaises(service.DeepSeekError):
            service.solve_problem({"english_prompt": PROMPT, "solution_file": "../main.py"})

    def test_ask_with_conversation_contract(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                          "DEEPSEEK_API_KEY": "sk-test-only"}):
            with mock.patch.object(service, "_model_json", return_value={"answer": "可以继续追问。"}) as model:
                result = service.answer_question({
                    "question": "那负索引呢？",
                    "conversation": [
                        {"role": "user", "content": "切片为什么安全？"},
                        {"role": "assistant", "content": "切片会截断到边界。"},
                        {"role": "ignored", "content": "不应发送"},
                    ]})
            self.assertEqual(result["answer"], "可以继续追问。")
            data = model.call_args.args[1]
            self.assertEqual(data["question"], "那负索引呢？")
            self.assertEqual(data["conversation"], [
                {"role": "user", "content": "切片为什么安全？"},
                {"role": "assistant", "content": "切片会截断到边界。"},
            ])
            with self.assertRaises(service.DeepSeekError):
                service.answer_question({"question": "x", "conversation": "invalid"})

    def test_generate_notebook_contract(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                          "DEEPSEEK_API_KEY": "sk-test-only"}):
            model_result = {"title": "列表与切片", "summary": "学会创建和切分列表。",
                            "cells": [
                                {"type": "markdown", "content": "# 列表与切片\n\n先看索引。"},
                                {"type": "code", "content": "```python\nnums = [1, 2, 3]\nprint(nums[1:])\n```"},
                                {"type": "markdown", "content": "## 练习\n\n<details><summary>答案</summary>完成。</details>"},
                            ]}
            with mock.patch.object(service, "_model_json", return_value=model_result) as model:
                result = service.generate_notebook({
                    "topic": "Python 列表与切片",
                    "knowledge_points": ["列表创建", "索引与切片"],
                    "notes": "面向初学者。",
                    "source_items": [{"title": "List Slicing", "tags": ["列表"],
                                      "summary": "切片", "preview": "nums[1:3]"}]})
            self.assertEqual((result["title"], result["cell_count"]), ("列表与切片", 3))
            self.assertTrue(result["filename"].endswith(".ipynb"))
            notebook = result["notebook"]
            self.assertEqual((notebook["nbformat"], notebook["nbformat_minor"]), (4, 5))
            self.assertEqual([cell["cell_type"] for cell in notebook["cells"]],
                             ["markdown", "code", "markdown"])
            self.assertEqual("".join(notebook["cells"][1]["source"]),
                             "nums = [1, 2, 3]\nprint(nums[1:])")
            data = model.call_args.args[1]
            self.assertEqual(data["topic"], "Python 列表与切片")
            self.assertEqual(data["knowledge_points"], ["列表创建", "索引与切片"])
            self.assertEqual(data["source_items"][0]["title"], "List Slicing")
            with self.assertRaises(service.DeepSeekError):
                service.generate_notebook({"topic": "空知识点", "knowledge_points": []})
            with mock.patch.object(service, "_model_json", return_value={
                    "title": "过长", "summary": "",
                    "cells": [{"type": "markdown", "content": f"cell {i}"} for i in range(20)]}):
                capped = service.generate_notebook({"topic": "过长", "knowledge_points": ["a"]})
            self.assertLessEqual(capped["cell_count"], 16)

    def test_multifile_validation(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                          "DEEPSEEK_API_KEY": "sk-test-only"}):
            base = {"english_prompt": PROMPT, "answer_code": ANSWER, "language": "python"}
            for files in ([{"name": "../evil.py", "content": "x"}],
                          [{"name": "main.py", "content": "x"}] * 9,
                          [{"name": "main.py", "content": "x"},
                           {"name": "main.py", "content": "y"}]):
                with self.subTest(files=str(files)[:80]):
                    with self.assertRaises(service.DeepSeekError):
                        service.evaluate_answer({**base, "files": files})

    def test_ai_requests_bypass_system_proxy_by_default(self):
        import urllib.request
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PYSTEP_AI_USE_PROXY", None)
            service._OPENER = None
            try:
                opener = service._opener()
                self.assertFalse(any(isinstance(handler, urllib.request.ProxyHandler)
                                     for handler in opener.handlers))
            finally:
                service._OPENER = None

    def test_validation_and_record_id_path(self):
        with self.assertRaises(service.DeepSeekError) as context:
            service.translate_problem({"english_prompt": PROMPT, "language": []})
        self.assertEqual(context.exception.status, 400)
        with self.assertRaises(service.DeepSeekError):
            service.hint_for_problem({"english_prompt": PROMPT, "level": 4})
        with self.assertRaises(service.DeepSeekError):
            service.get_solved("../key")

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI is only available on Windows")
    def test_dpapi_key_is_encrypted_outside_repo(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory}, clear=False):
            with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
                key = "sk-test-dpapi-only"
                service.store_api_key(key)
                ciphertext = (Path(directory) / "deepseek_key.bin").read_bytes()
                self.assertNotIn(key.encode(), ciphertext)
                self.assertEqual(service.read_api_key(), key)

    def test_upstream_json_contract_and_truncation(self):
        class FakeResponse:
            def __init__(self, body):
                self.stream = io.BytesIO(body)
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self, count):
                return self.stream.read(count)
        with mock.patch.dict(os.environ, {"DEEPSEEK_API_KEY": "sk-test-only"}):
            valid = json.dumps({"choices": [{"finish_reason": "stop",
                                              "message": {"content": '{"translation":"你好"}'}}]}).encode()
            with mock.patch.object(service, "_open", return_value=FakeResponse(valid)) as call:
                self.assertEqual(service._model_json("JSON please", {"x": 1})["translation"], "你好")
                request = call.call_args.args[0]
                body = json.loads(request.data)
                self.assertEqual((request.full_url, body["model"], body["response_format"]),
                                 (service.API_URL, service.FAST_MODEL, {"type": "json_object"}))
                self.assertEqual((body["max_tokens"], body["temperature"]), (8192, 0))
                self.assertTrue(request.get_header("Authorization").startswith("Bearer "))
            with mock.patch.object(service, "_open", return_value=FakeResponse(valid)) as review_call:
                service._model_json("JSON please", {"x": 1}, review=True)
                review_body = json.loads(review_call.call_args.args[0].data)
                self.assertEqual((review_body["model"], review_body["max_tokens"],
                                  review_body["thinking"], review_body["temperature"]),
                                 (service.REVIEW_MODEL, 1024, {"type": "disabled"}, 0))
            truncated = json.dumps({"choices": [{"finish_reason": "length",
                                                  "message": {"content": '{"translation":"x"}'}}]}).encode()
            with mock.patch.object(service, "_open", return_value=FakeResponse(truncated)):
                with self.assertRaises(service.DeepSeekError):
                    service._model_json("JSON please", {"x": 1})


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": self.directory.name,
                                                "DEEPSEEK_API_KEY": "sk-test-only"})
        self.env.start()
        self.server = LearningServer(("127.0.0.1", 0), [])
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(2)
        self.env.stop()
        self.directory.cleanup()

    def request(self, method, path, payload=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        body = json.dumps(payload).encode() if payload is not None else None
        request_headers = {"Content-Type": "application/json"} if body is not None else {}
        request_headers.update(headers or {})
        connection.request(method, path, body=body, headers=request_headers)
        response = connection.getresponse()
        status = response.status
        data = json.loads(response.read())
        connection.close()
        return status, data

    def test_http_translate_review_and_saved_detail(self):
        def model(system, data, *, review=False, max_tokens=None):
            return ({"verdict": "correct", "explanation": "可返回两倍。", "issues": [],
                     "suggestions": []} if review else {"translation": "读取整数 n，输出两倍。"})
        with mock.patch.object(service, "_model_json", side_effect=model):
            self.assertEqual(self.request("GET", "/api/ai/status"), (200, {"configured": True}))
            status, translated = self.request("POST", "/api/ai/translate",
                                              {"english_prompt": PROMPT, "language": "python"})
            self.assertEqual(status, 200)
            reviewed = self.request("POST", "/api/ai/evaluate", {
                "english_prompt": PROMPT, "translation": translated["translation"],
                "initial_code": INITIAL, "answer_code": ANSWER,
                "language": "python"})[1]
            self.assertEqual(reviewed["verdict"], "correct")
        status, listing = self.request("GET", "/api/ai/solved")
        self.assertEqual((status, listing["total"]), (200, 1))
        status, detail = self.request("GET", "/api/ai/solved/" + reviewed["saved_id"])
        self.assertEqual((status, detail["initial_code"], detail["answer_code"]),
                         (200, INITIAL, ANSWER))

    def test_http_review_accepts_project_files(self):
        test_code = "from main import solve\nassert solve(2) == 4\n"
        with mock.patch.object(service, "_model_json", return_value={
                "verdict": "correct", "explanation": "可返回两倍。", "issues": [],
                "suggestions": []}):
            status, reviewed = self.request("POST", "/api/ai/evaluate", {
                "english_prompt": PROMPT, "translation": "返回两倍。",
                "initial_code": INITIAL, "answer_code": ANSWER, "language": "python",
                "test_code": test_code,
                "files": [{"name": "main.py", "content": ANSWER},
                          {"name": "main_test.py", "content": test_code}]})
        self.assertEqual((status, reviewed["verdict"]), (200, "correct"))
        status, detail = self.request("GET", "/api/ai/solved/" + reviewed["saved_id"])
        self.assertEqual(status, 200)
        self.assertEqual([item["name"] for item in detail["files"]],
                         ["main.py", "main_test.py"])
        self.assertEqual(detail["test_code"], test_code)

    def test_http_ask_question(self):
        with mock.patch.object(service, "_model_json",
                               return_value={"answer": "用 f-string 更直观。"}):
            status, result = self.request("POST", "/api/ai/ask", {
                "question": "这里为什么用 f-string？",
                "context": {"code": "x = 1", "language": "python"}})
        self.assertEqual((status, result["answer"]), (200, "用 f-string 更直观。"))
        self.assertEqual(self.request("POST", "/api/ai/ask", {"question": " "})[0], 400)
        self.assertEqual(self.request("POST", "/api/ai/ask", {
            "question": "hi", "context": "bad"})[0], 400)

    def test_http_solve_problem(self):
        with mock.patch.object(service, "_model_json", return_value={
                "code": "def solve(n):\n    return n * 2\n", "explanation": "乘以二。"}):
            status, result = self.request("POST", "/api/ai/solve", {
                "english_prompt": PROMPT, "language": "python",
                "execution_mode": "function", "solution_file": "main.py"})
        self.assertEqual((status, result["code"], result["file"]),
                         (200, "def solve(n):\n    return n * 2", "main.py"))

    def test_http_key_and_origin_guards(self):
        valid = {"english_prompt": PROMPT, "language": "python"}
        self.assertEqual(self.request("POST", "/api/ai/translate", valid,
                                      {"Origin": "https://example.com"})[0], 403)
        self.assertEqual(self.request("POST", "/api/ai/translate", {})[0], 400)
        self.assertEqual(self.request("GET", "/api/ai/solved/" + "a" * 64)[0], 404)
        self.server.ai_slots.acquire()
        self.server.ai_slots.acquire()
        try:
            self.assertEqual(self.request("POST", "/api/ai/translate", valid)[0], 429)
        finally:
            self.server.ai_slots.release()
            self.server.ai_slots.release()

    def test_mybank_folder_move_and_ai_organize_endpoints(self):
        record_id = service.save_solved({"english_prompt": "Two sum on array.",
                                         "chinese_translation": "数组两数之和。",
                                         "initial_code": "start", "answer_code": "answer",
                                         "language": "python"})
        status, bank = self.request("GET", "/api/mybank")
        self.assertEqual((status, bank["total"]), (200, 1))
        status, created = self.request("POST", "/api/mybank",
                                       {"action": "create_folder", "name": "数组与哈希"})
        self.assertEqual(status, 200)
        folder_id = created["folder"]["id"]
        status, moved = self.request("POST", "/api/mybank", {
            "action": "move", "record_id": record_id, "folder_id": folder_id})
        self.assertEqual(status, 200)
        self.assertEqual(moved["bank"]["items"][0]["folder_id"], folder_id)
        with mock.patch.object(service, "_model_json", return_value={
                "folders": ["算法"],
                "assignments": [{"id": record_id, "folder": "算法", "tags": ["哈希"],
                                 "difficulty": "入门", "summary": "两数之和"}]}):
            status, organized = self.request("POST", "/api/ai/organize", {})
        self.assertEqual(status, 200)
        self.assertEqual(organized["organized"], 1)
        self.assertTrue(any(folder["name"] == "算法" for folder in organized["bank"]["folders"]))

    def test_notebook_endpoint_returns_ipynb_json(self):
        with mock.patch.object(service, "_model_json", return_value={
                "title": "字典基础", "summary": "学会使用字典。",
                "cells": [{"type": "markdown", "content": "# 字典"},
                          {"type": "code", "content": "d = {'a': 1}\nprint(d['a'])"}]}):
            status, result = self.request("POST", "/api/ai/notebook", {
                "topic": "Python 字典", "knowledge_points": ["创建", "访问"]})
        self.assertEqual(status, 200)
        self.assertEqual(result["notebook"]["nbformat"], 4)
        self.assertEqual(result["cell_count"], 2)
        self.assertTrue(result["filename"].endswith(".ipynb"))

    def test_key_update_and_open_folder_endpoints(self):
        with mock.patch.object(service, "store_api_key") as store:
            status, result = self.request("POST", "/api/ai/key", {"key": "sk-test-ui-only"})
        self.assertEqual((status, result), (200, {"configured": True}))
        store.assert_called_once_with("sk-test-ui-only")
        self.assertEqual(self.request("POST", "/api/ai/key", {"key": ""})[0], 400)
        with mock.patch("server.open_solved_folder", return_value="E:/test code/data/solved") as opener:
            status, result = self.request("POST", "/api/mybank", {"action": "open_folder"})
        self.assertEqual((status, result["path"]), (200, "E:/test code/data/solved"))
        opener.assert_called_once()


class BankTests(unittest.TestCase):
    def test_folders_moves_ai_organization_and_record_safety(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.dict(os.environ, {"PYSTEP_AI_DATA_DIR": directory,
                                          "DEEPSEEK_API_KEY": "sk-test-only"}):
            ids = [service.save_solved({"english_prompt": prompt, "chinese_translation": "翻译",
                                        "initial_code": "start", "answer_code": "answer",
                                        "language": language})
                   for prompt, language in [("Two sum on array.", "javascript"),
                                            ("Write SQL for users.", "sql")]]
            self.assertEqual(service.list_bank()["total"], 2)
            folder = service.create_folder("数组与哈希")
            service.move_record(ids[0], folder["id"])
            moved = next(item for item in service.list_bank()["items"] if item["id"] == ids[0])
            self.assertEqual(moved["folder_id"], folder["id"])
            service.rename_folder(folder["id"], "数组")
            self.assertTrue(any(item["name"] == "数组" for item in service.list_bank()["folders"]))
            with mock.patch.object(service, "_model_json", return_value={
                    "folders": ["Python 基础"],
                    "assignments": [{"id": ids[1], "folder": "Python 基础",
                                     "tags": ["SQL"], "difficulty": "基础",
                                     "summary": "按条件查询用户"}]}):
                result = service.organize_bank()
            self.assertEqual((result["organized"], result["total"]), (1, 2))
            organized = next(item for item in service.list_bank()["items"] if item["id"] == ids[1])
            self.assertEqual((organized["tags"], organized["difficulty"]),
                             (["SQL"], "基础"))
            service.delete_folder(folder["id"])
            bank = service.list_bank()
            self.assertEqual(bank["total"], 2)
            self.assertTrue(next(item for item in bank["items"] if item["id"] == ids[0])["folder_id"] == "unsorted")

    def test_data_root_migrates_legacy_profile_without_deleting_it(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            legacy = base / "PyStep"
            (legacy / "solved").mkdir(parents=True)
            record = legacy / "solved" / ("a" * 64 + ".json")
            record.write_text(json.dumps({"id": "a" * 64, "english_prompt": "Old prompt"}), encoding="utf-8")
            key = legacy / "deepseek_key.bin"
            key.write_bytes(b"encrypted-key")
            project = base / "project-data"
            with mock.patch.object(service, "PROJECT_DATA_DIR", project), \
                 mock.patch.dict(os.environ, {"LOCALAPPDATA": str(base)}):
                os.environ.pop("PYSTEP_AI_DATA_DIR", None)
                root = service.data_root()
                self.assertEqual(root, project)
                self.assertTrue((project / "solved" / record.name).is_file())
                self.assertEqual((project / "deepseek_key.bin").read_bytes(), b"encrypted-key")
                self.assertTrue((project / service.MIGRATION_MARKER).is_file())
                self.assertTrue(record.is_file())
                self.assertEqual(service.data_root(), project)


if __name__ == "__main__":
    unittest.main()
