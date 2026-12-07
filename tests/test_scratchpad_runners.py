"""Focused checks for optional local scratchpad language runners."""

from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import scratchpad_runners as runners


def run(code, case, language, execution_mode="stdin"):
    return runners.execute_scratchpad_language(code, case, "run", language, execution_mode)


class ScratchpadRunnerTests(unittest.TestCase):
    def test_msvc_diagnostic_source_line(self):
        self.assertEqual(runners._source_line('main.c(3): error C2065: undeclared identifier',
                                              'main.c'), 3)

    def test_sql_query_with_optional_schema_and_user_expected(self):
        query = run("SELECT 1 AS n", {"args": [], "expected": [[1]]}, "sql", "function")
        self.assertEqual((query["status"], query["cases"][0]["actual"]), ("accepted", [[1]]))
        schema = "CREATE TABLE numbers(n INTEGER); INSERT INTO numbers VALUES (3);"
        query = run("SELECT n FROM numbers", {"args": [], "expected": [[3]], "setup_sql": schema},
                    "sql", "function")
        self.assertEqual(query["status"], "accepted")
        denied = run("DELETE FROM numbers", {"args": [], "custom": True,
                                              "setup_sql": schema}, "sql", "function")
        self.assertEqual(denied["status"], "runtime_error")

    def test_capabilities_include_all_selectable_languages(self):
        capabilities = runners.scratchpad_capabilities()
        self.assertEqual(set(capabilities), {"python", "javascript", "typescript", "go", "c", "sql"})
        self.assertTrue(capabilities["python"]["available"])
        self.assertTrue(capabilities["sql"]["available"])

    def test_missing_compilers_return_dependency_result(self):
        with mock.patch.object(runners, "_c_compiler", return_value=None):
            result = run("int main(void){return 0;}", {"stdin": "", "custom": True}, "c")
        self.assertEqual(result["status"], "missing_dependency")
        self.assertIn("PATH", result["error"]["hint"])
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.object(runners, "ROOT", Path(directory)), \
             mock.patch.object(runners.shutil, "which", return_value=None):
            result = run("package main", {"stdin": "", "custom": True}, "go")
        self.assertEqual(result["status"], "missing_dependency")
        with mock.patch.object(runners, "_typescript_compiler", return_value=None):
            result = run("console.log(1)", {"stdin": "", "custom": True}, "typescript")
        self.assertEqual(result["status"], "missing_dependency")
        self.assertIn("npm install", result["error"]["hint"])

    @unittest.skipUnless(runners._typescript_compiler(), "TypeScript compiler unavailable")
    def test_typescript_function_typecheck_and_runtime(self):
        code = "export function solve(a: number, b: number): number { return a + b; }"
        result = run(code, {"args": [2, 3], "expected": 5}, "typescript", "function")
        self.assertEqual((result["status"], result["cases"][0]["actual"]), ("accepted", 5))
        failed = run("const n: number = 'x'; function solve(){ return n; }",
                     {"args": [], "custom": True}, "typescript", "function")
        self.assertEqual(failed["status"], "syntax_error")
        self.assertEqual(failed["error"]["line"], 1)
        generated_line = run('export function solve(): number {\n throw new Error("boom")\n}',
                             {"args": [], "custom": True}, "typescript", "function")
        self.assertEqual(generated_line["status"], "runtime_error")
        self.assertIsNone(generated_line["error"]["line"])

    @unittest.skipUnless(runners._typescript_compiler() and shutil.which("node"),
                         "TypeScript/Node.js unavailable")
    def test_typescript_script_stdin_and_stdout_comparison(self):
        code = "import { readFileSync } from 'node:fs'; console.log(readFileSync(0, 'utf8').trim());"
        result = run(code, {"stdin": "hello\n", "expected": "hello\n"}, "typescript")
        self.assertEqual((result["status"], result["cases"][0]["actual"]), ("accepted", "hello\n"))
        mismatch = run(code, {"stdin": "hello\n", "expected": "bye\n"}, "typescript")
        self.assertEqual(mismatch["status"], "wrong_answer")
        self.assertTrue(mismatch["cases"][0].get("hint"))

    @unittest.skipUnless(shutil.which("node"), "Node.js unavailable")
    def test_javascript_script_runtime_line(self):
        result = run('console.log(1)\nthrow new Error("boom")',
                     {"stdin": "", "custom": True}, "javascript")
        self.assertEqual((result["status"], result["error"]["line"]),
                         ("runtime_error", 2))

    @unittest.skipUnless(runners._typescript_compiler() and shutil.which("node"),
                         "TypeScript/Node.js unavailable")
    def test_typescript_script_runtime_source_line(self):
        result = run('const message: string = "boom";\nthrow new Error(message)',
                     {"stdin": "", "custom": True}, "typescript")
        self.assertEqual((result["status"], result["error"]["line"]),
                         ("runtime_error", 2))

    @unittest.skipUnless(shutil.which("go") or (runners.ROOT / ".tools/go/bin/go.exe").is_file(),
                         "Go compiler unavailable")
    def test_go_stdin(self):
        code = 'package main\nimport "fmt"\nfunc main(){var s string; fmt.Scan(&s); fmt.Println(s)}'
        result = run(code, {"stdin": "hello\n", "expected": "hello\n"}, "go")
        self.assertEqual(result["status"], "accepted")

    @unittest.skipUnless(shutil.which("go") or (runners.ROOT / ".tools/go/bin/go.exe").is_file(),
                         "Go compiler unavailable")
    def test_go_panic_source_line(self):
        result = run('package main\nfunc main(){\n panic("boom")\n}',
                     {"stdin": "", "custom": True}, "go")
        self.assertEqual((result["status"], result["error"]["line"]),
                         ("runtime_error", 3))

    @unittest.skipUnless(runners._c_compiler(), "C compiler unavailable")
    def test_c_stdin(self):
        code = '#include <stdio.h>\nint main(void){int n; if(scanf("%d", &n)!=1) return 1; printf("%d\\n", n+1); return 0;}'
        result = run(code, {"stdin": "4\n", "expected": "5\n"}, "c")
        self.assertEqual(result["status"], "accepted")

    def test_bounded_process_timeout_and_output(self):
        with tempfile.TemporaryDirectory() as directory:
            state, _, _, _ = runners._bounded_process(
                [sys.executable, "-c", "import time; time.sleep(2)"],
                Path(directory), timeout=0.1)
            self.assertEqual(state, "timeout")
            state, output, _, _ = runners._bounded_process(
                [sys.executable, "-c", "print('x'*200000)"],
                Path(directory), timeout=2)
            self.assertEqual(state, "output_limit")
            self.assertLessEqual(len(output), runners.MAX_OUTPUT_BYTES)


if __name__ == "__main__":
    unittest.main()
