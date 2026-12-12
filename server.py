"""Local-only PyStep web server. Run: python server.py [--port 8765]."""
from __future__ import annotations

import argparse
import copy
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.metadata
import importlib.util
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
from urllib.parse import urlsplit, unquote, parse_qs

from runner import execute, EXECUTION_TIMEOUT, MAX_CODE_BYTES, MAX_STDOUT_CHARS

ROOT = Path(__file__).resolve().parent
MAX_BODY_BYTES = 256 * 1024
MAX_CONCURRENT_RUNS = 2
# Windows' registry maps .svg to "image/svg", which browsers reject as an image.
# Spell out the types the page relies on instead of trusting mimetypes there.
STATIC_CONTENT_TYPES = {
    ".css": "text/css", ".html": "text/html", ".js": "text/javascript",
    ".json": "application/json", ".map": "application/json", ".md": "text/markdown",
    ".svg": "image/svg+xml", ".ico": "image/x-icon", ".png": "image/png",
    ".woff2": "font/woff2",
}
DEMO_ITEMS = [
    {"id": 1, "name": "Python 笔记本", "price": 18.5, "stock": 12},
    {"id": 2, "name": "算法练习册", "price": 32.0, "stock": 0},
    {"id": 3, "name": "代码贴纸", "price": 6.0, "stock": 40},
    {"id": 4, "name": "Python 书签", "price": 4.5, "stock": 25},
]


def load_problems():
    from curriculum.beginner import PROBLEMS as beginner
    from curriculum.advanced import PROBLEMS as advanced
    from curriculum.algorithms import PROBLEMS as algorithms
    from curriculum.web import PROBLEMS as web
    from curriculum.recruitment import PROBLEMS as recruitment
    from curriculum.competitive import PROBLEMS as competitive
    problems = sorted(beginner + advanced + algorithms + web + recruitment + competitive, key=lambda p: p["id"])
    ids = [p["id"] for p in problems]
    if len(ids) != len(set(ids)):
        raise ValueError("题目编号重复")
    return problems


@lru_cache(maxsize=1)
def dependency_info():
    from scratchpad_runners import scratchpad_capabilities
    dependencies = {}
    for name, distribution in (("numpy", "numpy"), ("pandas", "pandas"),
                               ("matplotlib", "matplotlib"), ("sklearn", "scikit-learn")):
        try:
            version = importlib.metadata.version(distribution)
            available = importlib.util.find_spec(name) is not None
        except (importlib.metadata.PackageNotFoundError, ImportError, ValueError):
            available, version = False, None
        dependencies[name] = {"available": available, "version": version}
    node = shutil.which("node")
    node_version = None
    if node:
        try:
            flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            node_version = subprocess.check_output([node, "--version"], timeout=3, text=True, creationflags=flags).strip()
        except (OSError, subprocess.SubprocessError):
            node = None
    dependencies["node"] = {"available": bool(node), "version": node_version}
    return {"python": sys.version.split()[0], "dependencies": dependencies,
            "scratchpad_languages": scratchpad_capabilities(),
            "execution_timeout": EXECUTION_TIMEOUT, "sqlite": __import__("sqlite3").sqlite_version,
            "languages": ["python", "sql", "javascript"],
            'execution_modes': ['function', 'stdin'], 'acm_output_comparison': 'tokens',
            "demo_api": [{"method": "GET", "path": "/api/demo/items?q=Python&limit=2", "description": "按名称筛选商品；total 是筛选后、截取前的数量。"},
                         {"method": "GET", "path": "/api/demo/items/1", "description": "按 id 获取商品；不存在返回 404。"},
                         {"method": "POST", "path": "/api/demo/echo", "description": "发送 JSON，返回 {received: 原始 JSON}。"}]}


def parse_json(text):
    def invalid_constant(value):
        raise ValueError(f"JSON 不支持 {value}，请使用 null、数字或字符串。")
    data = json.loads(text, parse_constant=invalid_constant)
    # The JSON decoder accepts lone UTF-16 surrogates; our UTF-8 API does not.
    json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return data


def open_solved_folder():
    """Open the local saved-problem folder in the operating system's file manager."""
    from deepseek_service import data_root
    folder = data_root() / "solved"
    folder.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        os.startfile(str(folder))
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        subprocess.Popen(["xdg-open", str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return str(folder)


class LearningServer(ThreadingHTTPServer):
    daemon_threads = True
    # Windows interprets SO_REUSEADDR as "let another process share this port",
    # so keeping it on can silently run two copies of the platform on 8765.
    allow_reuse_address = os.name != "nt"

    def __init__(self, address, problems=None):
        if address[0] != "127.0.0.1":
            raise ValueError("本平台只能绑定 127.0.0.1")
        self.problems = load_problems() if problems is None else problems
        self.problem_map = {p["id"]: p for p in self.problems}
        self.run_slots = threading.BoundedSemaphore(MAX_CONCURRENT_RUNS)
        self.ai_slots = threading.BoundedSemaphore(2)
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    server_version = "PyStep/2.0"

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, fmt, *args):
        # Keep the console readable; execution errors are shown inside the app.
        if args and str(args[1] if len(args) > 1 else "") not in {"200", "304"}:
            super().log_message(fmt, *args)

    def reply(self, status, body, content_type="application/json; charset=utf-8"):
        data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8") if isinstance(body, (dict, list)) else body
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store" if content_type.startswith("application/json") else "no-cache")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def fail(self, status, message):
        self.reply(status, {"error": {"type": "RequestError", "message": message, "line": None,
                                      "hint": "检查请求内容后重试。", "traceback": ""}})

    def _discard_body(self):
        """Read a rejected request body so closing the socket does not reset the client."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except (TypeError, ValueError):
            return
        if not 0 < length <= MAX_BODY_BYTES:
            return
        try:
            self.rfile.read(length)
        except (OSError, ValueError):
            pass

    def local_request(self, check_origin=False):
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            hosts.update({"127.0.0.1", "localhost"})
        host = self.headers.get("Host", "").lower()
        if host not in hosts:
            self.fail(403, "仅允许通过本机 127.0.0.1 或 localhost 访问。")
            return False
        if check_origin:
            origin = self.headers.get("Origin")
            if origin is not None and origin.lower() != "http://" + host:
                self.fail(403, "已拒绝来自其他网站的执行请求，请直接打开本地练习平台。")
                return False
            if self.headers.get("Sec-Fetch-Site", "") not in {"", "same-origin", "none"}:
                self.fail(403, "执行请求必须来自当前本地页面。")
                return False
        return True

    def do_GET(self):
        if not self.local_request():
            return
        path = unquote(urlsplit(self.path).path)
        if path == "/api/demo/items":
            query = parse_qs(urlsplit(self.path).query)
            term = query.get("q", [""])[0].casefold()
            try:
                limit = int(query.get("limit", ["100"])[0])
                if not 0 <= limit <= 100:
                    raise ValueError()
            except ValueError:
                self.fail(400, "limit 必须是 0 至 100 的整数。")
                return
            items = [item for item in DEMO_ITEMS if term in item["name"].casefold()]
            self.reply(200, {"items": items[:limit], "total": len(items)})
            return
        demo_match = re.fullmatch(r"/api/demo/items/(\d+)", path)
        if demo_match:
            item = next((item for item in DEMO_ITEMS if item["id"] == int(demo_match.group(1))), None)
            if item is None:
                self.fail(404, "商品不存在。")
            else:
                self.reply(200, item)
            return
        if path == "/api/meta":
            self.reply(200, dependency_info())
            return
        if path == "/api/ai/status":
            from deepseek_service import key_configured
            self.reply(200, {"configured": key_configured()})
            return
        if path == "/api/ai/solved":
            from deepseek_service import list_solved
            self.reply(200, list_solved())
            return
        if path == "/api/mybank":
            from deepseek_service import DeepSeekError, list_bank
            try:
                self.reply(200, list_bank())
            except DeepSeekError as exc:
                self.fail(exc.status, str(exc))
            return
        solved_match = re.fullmatch(r"/api/ai/solved/([0-9a-f]{64})", path)
        if solved_match:
            from deepseek_service import DeepSeekError, get_solved
            try:
                self.reply(200, get_solved(solved_match.group(1)))
            except DeepSeekError as exc:
                self.fail(exc.status, str(exc))
            return
        if path == "/api/problems":
            excluded = {"tests", "solution", "explanation", "hints", "concept", "starter"}
            problems = [{k: v for k, v in p.items() if k not in excluded} for p in self.server.problems]
            chapters = {}
            for problem in self.server.problems:
                chapter = chapters.setdefault(problem["chapter"], {"id": problem["chapter"], "title": problem["chapter_title"], "count": 0})
                chapter["count"] += 1
            self.reply(200, {"problems": problems, "chapters": list(chapters.values()), "total": len(problems)})
            return
        match = re.fullmatch(r"/api/problems/(\d+)", path)
        if match:
            problem = self.server.problem_map.get(int(match.group(1)))
            if problem is None:
                self.fail(404, "没有找到这道题。")
            else:
                self.reply(200, {k: v for k, v in problem.items() if k != "tests"})
            return
        if path.startswith("/api/"):
            self.fail(404, "接口不存在。")
            return
        static = (ROOT / "static").resolve()
        # The document refers to assets as /static/app.js and /static/styles.css.
        # Keep the files inside the one allow-listed directory instead of treating
        # "static" as a second nested directory.
        relative = path.lstrip("/")
        if relative.startswith("static/"):
            relative = relative[len("static/"):]
        candidate = (static / (relative or "index.html")).resolve()
        if not candidate.is_relative_to(static) or not candidate.is_file():
            self.fail(404, "页面或文件不存在。")
            return
        mime = STATIC_CONTENT_TYPES.get(candidate.suffix.lower()) or mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        if candidate.suffix == ".js":
            mime = "text/javascript"
        if mime.startswith("text/"):
            mime += "; charset=utf-8"
        try:
            self.reply(200, candidate.read_bytes(), mime)
        except OSError:
            self.fail(500, "文件读取失败。")

    def do_OPTIONS(self):
        self.fail(403, "本地平台不允许跨站请求。")

    def do_POST(self):
        if not self.local_request(check_origin=True):
            self._discard_body()
            return
        endpoint = urlsplit(self.path).path
        if endpoint not in {"/api/run", "/api/scratchpad", "/api/scratchpad/files",
                            "/api/demo/echo", "/api/ai/translate", "/api/ai/hint",
                            "/api/ai/evaluate", "/api/ai/ask", "/api/ai/solve",
                            "/api/ai/organize", "/api/ai/notebook", "/api/ai/key",
                            "/api/mybank"}:
            self._discard_body()
            self.fail(404, "接口不存在。")
            return
        if self.headers.get_content_type() != "application/json":
            self._discard_body()
            self.fail(400, "请求必须使用 application/json 格式。")
            return
        if self.headers.get("Transfer-Encoding"):
            self.fail(400, "不支持分块请求。")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY_BYTES:
                self.fail(400, f"请求为空或过大（上限 {MAX_BODY_BYTES // 1024} KB）。")
                return
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("请求未完整传输。")
            payload = parse_json(data.decode("utf-8"))
        except (ValueError, UnicodeError, TimeoutError, RecursionError):
            self.fail(400, "无法读取 JSON；请检查括号、引号、逗号和请求长度。")
            return
        if endpoint == "/api/demo/echo":
            self.reply(200, {"received": payload})
            return
        if not isinstance(payload, dict):
            self.fail(400, "请求应是 JSON 对象。")
            return
        if endpoint == "/api/scratchpad":
            self.run_scratchpad(payload)
            return
        if endpoint == "/api/scratchpad/files":
            self.run_scratchpad_files(payload)
            return
        if endpoint == "/api/mybank":
            self.run_mybank(payload)
            return
        if endpoint == "/api/ai/key":
            self.run_ai_key(payload)
            return
        if endpoint in {"/api/ai/translate", "/api/ai/hint", "/api/ai/evaluate",
                        "/api/ai/ask", "/api/ai/solve", "/api/ai/organize",
                        "/api/ai/notebook"}:
            self.run_ai(endpoint, payload)
            return
        problem_id, code, mode = payload.get("problem_id"), payload.get("code"), payload.get("mode", "run")
        if type(problem_id) is not int:
            self.fail(400, "problem_id 必须是整数。")
            return
        problem = self.server.problem_map.get(problem_id)
        if problem is None:
            self.fail(404, "没有找到这道题。")
            return
        try:
            valid_code = isinstance(code, str) and bool(code.strip()) and len(code.encode("utf-8")) <= MAX_CODE_BYTES
        except UnicodeError:
            valid_code = False
        if not valid_code:
            self.fail(400, f"请填写代码，且代码不得超过 {MAX_CODE_BYTES // 1024} KB。")
            return
        if not isinstance(mode, str) or mode not in {"run", "submit", "trace"}:
            self.fail(400, "mode 必须为 run、submit 或 trace。")
            return
        if mode == 'trace' and problem.get('language', 'python') != 'python':
            self.fail(400, '逐步观察目前支持 Python 题。')
            return
        execution_mode = problem.get('execution_mode', 'function')
        if mode != 'submit' and execution_mode == 'stdin' and 'custom_args' in payload:
            self.fail(400, 'ACM 题请使用 custom_stdin 传入标准输入文本。')
            return
        if mode != 'submit' and execution_mode != 'stdin' and 'custom_stdin' in payload:
            self.fail(400, '函数题请使用 custom_args 传入参数数组。')
            return
        if 'custom_stdin' in payload and mode != 'submit':
            stdin = payload['custom_stdin']
            if not isinstance(stdin, str) or len(stdin.encode('utf-8')) > 64 * 1024:
                self.fail(400, '标准输入必须是字符串，且不能超过 64 KB。')
                return
            cases = [{'stdin': stdin, 'expected': None, 'custom': True}]
        elif "custom_args" in payload and mode != 'submit':
            args = payload["custom_args"]
            if not isinstance(args, list) or len(args) != len(problem["parameters"]):
                self.fail(400, f"自定义输入必须是 JSON 数组，包含 {len(problem['parameters'])} 个参数，顺序与 solve 一致。")
                return
            cases = [{"args": args, "expected": None, "custom": True}]
        else:
            cases = copy.deepcopy(problem["tests"] if mode == "submit" else problem["examples"])
        if mode == 'trace':
            cases = cases[:1]
        if not self.server.run_slots.acquire(blocking=False):
            self.fail(429, "已有两份代码正在运行，请稍后重试。")
            return
        try:
            result = execute(code, cases, mode, language=problem.get("language", "python"),
                             setup_sql=problem.get("setup_sql", ""), execution_mode=execution_mode)
            result.setdefault('execution_mode', execution_mode)
            self.reply(200, result)
        except Exception:
            self.fail(500, "执行服务暂时出错，请重试或重新启动平台。")
            traceback = __import__("traceback")
            traceback.print_exc()
        finally:
            self.server.run_slots.release()

    def run_scratchpad(self, payload):
        """Run one learner-supplied case without touching the local question bank."""
        code = payload.get("code")
        try:
            valid_code = isinstance(code, str) and bool(code.strip()) and len(code.encode("utf-8")) <= MAX_CODE_BYTES
        except UnicodeError:
            valid_code = False
        if not valid_code:
            self.fail(400, f"请填写代码，且代码不得超过 {MAX_CODE_BYTES // 1024} KB。")
            return
        language = payload.get("language", "python")
        execution_mode = payload.get("execution_mode", "function")
        mode = payload.get("mode", "run")
        supported_modes = {"python": {"function", "stdin"}, "javascript": {"function", "stdin"},
                           "typescript": {"function", "stdin"}, "go": {"stdin"},
                           "c": {"stdin"}, "sql": {"function"}}
        if (not isinstance(language, str) or language not in supported_modes
                or not isinstance(execution_mode, str) or execution_mode not in supported_modes[language]
                or not isinstance(mode, str) or mode not in {"run", "trace"}):
            self.fail(400, "语言、运行方式或操作模式不受支持。")
            return
        if mode == "trace" and language != "python":
            self.fail(400, "逐步观察目前仅支持 Python。")
            return
        has_expected = "expected" in payload
        if "setup_sql" in payload and language != "sql":
            self.fail(400, "setup_sql 仅用于 SQL 模式。")
            return
        if language == "sql":
            setup_sql = payload.get("setup_sql", "")
            if not isinstance(setup_sql, str) or len(setup_sql.encode("utf-8")) > 64 * 1024:
                self.fail(400, "setup_sql 必须是字符串，且不能超过 64 KB。")
                return
        if execution_mode == "stdin":
            if "args" in payload:
                self.fail(400, "标准输入脚本请使用 stdin，不要传入 args。")
                return
            stdin = payload.get("stdin")
            if not isinstance(stdin, str) or len(stdin.encode("utf-8")) > 64 * 1024:
                self.fail(400, "stdin 必须是字符串，且不能超过 64 KB。")
                return
            if has_expected and (not isinstance(payload["expected"], str) or len(payload["expected"]) > MAX_STDOUT_CHARS):
                self.fail(400, f"标准输出预期必须是字符串，且不能超过 {MAX_STDOUT_CHARS} 字符。")
                return
            case = {"stdin": stdin, "expected": payload.get("expected")}
        else:
            if "stdin" in payload:
                self.fail(400, "函数模式请使用 args，不要传入 stdin。")
                return
            args = payload.get("args", [])
            if not isinstance(args, list):
                self.fail(400, "args 必须是参数数组。")
                return
            if len(json.dumps(args, ensure_ascii=False).encode("utf-8")) > 64 * 1024:
                self.fail(400, "args 不能超过 64 KB。")
                return
            if has_expected and len(json.dumps(payload["expected"], ensure_ascii=False).encode("utf-8")) > 64 * 1024:
                self.fail(400, "expected 不能超过 64 KB。")
                return
            case = {"args": args, "expected": payload.get("expected")}
            if language == "sql":
                case["setup_sql"] = setup_sql
        if not has_expected:
            case["custom"] = True
        if not self.server.run_slots.acquire(blocking=False):
            self.fail(429, "已有两份代码正在运行，请稍后重试。")
            return
        try:
            if language == "python" or (language == "javascript" and execution_mode == "function"):
                result = execute(code, [case], mode, language=language, execution_mode=execution_mode)
            else:
                from scratchpad_runners import execute_scratchpad_language
                result = execute_scratchpad_language(code, case, mode, language, execution_mode)
            if result["status"] == "accepted":
                result["status"] = "matched" if has_expected else "executed"
            elif result["status"] == "wrong_answer":
                result["status"] = "mismatch"
            result["comparison_source"] = "user" if has_expected else "none"
            self.reply(200, result)
        except Exception:
            self.fail(500, "执行服务暂时出错，请重试或重新启动平台。")
            traceback = __import__("traceback")
            traceback.print_exc()
        finally:
            self.server.run_slots.release()

    def run_scratchpad_files(self, payload):
        """Run a learner's small multi-file project, e.g. main.py + main_test.py."""
        from scratchpad_runners import FILE_SUFFIXES, execute_files
        language = payload.get("language", "python")
        if not isinstance(language, str) or language not in FILE_SUFFIXES:
            self.fail(400, "多文件运行目前支持 Python、JavaScript 和 TypeScript。")
            return
        stdin = payload.get("stdin", "")
        expected = payload.get("expected") if "expected" in payload else None
        if not self.server.run_slots.acquire(blocking=False):
            self.fail(429, "已有两份代码正在运行，请稍后重试。")
            return
        try:
            result = execute_files(payload.get("files"), payload.get("entry"),
                                   stdin=stdin, expected=expected, language=language)
            self.reply(200, result)
        except ValueError as exc:
            self.fail(400, str(exc))
        except Exception:
            self.fail(500, "执行服务暂时出错，请重试或重新启动平台。")
            traceback = __import__("traceback")
            traceback.print_exc()
        finally:
            self.server.run_slots.release()

    def run_mybank(self, payload):
        """Manage folders for locally saved AI problems without deleting records."""
        from deepseek_service import (DeepSeekError, create_folder, delete_folder,
                                      list_bank, move_record, rename_folder)
        action = payload.get("action")
        try:
            if action == "list":
                result = list_bank()
            elif action == "create_folder":
                result = {"folder": create_folder(payload.get("name")), "bank": list_bank()}
            elif action == "rename_folder":
                result = {"folder": rename_folder(payload.get("id"), payload.get("name")), "bank": list_bank()}
            elif action == "delete_folder":
                result = {**delete_folder(payload.get("id")), "bank": list_bank()}
            elif action == "move":
                result = {**move_record(payload.get("record_id"), payload.get("folder_id")), "bank": list_bank()}
            elif action == "open_folder":
                result = {"path": open_solved_folder()}
            else:
                self.fail(400, "不支持的题库操作。")
                return
            self.reply(200, result)
        except DeepSeekError as exc:
            self.fail(exc.status, str(exc))
        except OSError:
            self.fail(500, "题库文件暂时无法写入，请检查 data 目录权限。")

    def run_ai_key(self, payload):
        """Store the learner's own DeepSeek key locally; never return it."""
        from deepseek_service import DeepSeekError, store_api_key
        key = payload.get("key")
        if not isinstance(key, str) or not key.strip():
            self.fail(400, "API 密钥不能为空。")
            return
        try:
            store_api_key(key)
            self.reply(200, {"configured": True})
        except DeepSeekError as exc:
            self.fail(exc.status, str(exc))
        except OSError:
            self.fail(500, "密钥无法写入 data 目录，请检查权限。")

    def run_ai(self, endpoint, payload):
        """Call DeepSeek for learner-supplied text; keep the key server-side."""
        from deepseek_service import (DeepSeekError, answer_question, evaluate_answer,
                                      generate_notebook, hint_for_problem, key_configured,
                                      organize_bank, solve_problem, translate_problem)
        if not key_configured():
            self.fail(503, "DeepSeek 密钥尚未配置或无法读取。")
            return
        if not self.server.ai_slots.acquire(blocking=False):
            self.fail(429, "已有两项 AI 请求正在处理，请稍后重试。")
            return
        try:
            action = {"/api/ai/translate": translate_problem,
                      "/api/ai/hint": hint_for_problem,
                      "/api/ai/evaluate": evaluate_answer,
                      "/api/ai/ask": answer_question,
                      "/api/ai/solve": solve_problem,
                      "/api/ai/organize": lambda data: organize_bank(data.get("record_ids")),
                      "/api/ai/notebook": generate_notebook}[endpoint]
            self.reply(200, action(payload))
        except DeepSeekError as exc:
            self.fail(exc.status, str(exc))
        except Exception:
            # Unexpected errors may contain upstream request headers. Never log
            # or return their text because it could include the bearer token.
            self.fail(500, "AI 服务暂时出错，请稍后重试。")
        finally:
            self.server.ai_slots.release()


def main():
    parser = argparse.ArgumentParser(description="PyStep 本地 Python 练习平台")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    try:
        server = LearningServer(("127.0.0.1", args.port))
    except OSError as exc:
        print(f"无法启动：{exc}\n可以尝试：python server.py --port 8766", file=sys.stderr)
        return 1
    print(f"PyStep 已启动： http://127.0.0.1:{server.server_port}", flush=True)
    print("请在浏览器中打开上面的地址，按 Ctrl+C 停止服务。只运行你信任的本地代码。", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
