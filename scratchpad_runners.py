"""Run optional scratchpad languages without adding them to the graded curriculum.

The learner supplies this code, and the compiler/program runs with the current
user's permissions. These limits stop common mistakes; they are not a sandbox.
"""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from runner import MAX_STDOUT_CHARS, compare_stdout, execute


ROOT = Path(__file__).resolve().parent
COMPILE_TIMEOUT = 60
RUN_TIMEOUT = 12
MAX_OUTPUT_BYTES = MAX_STDOUT_CHARS * 4


def _detail(kind: str, message: str, hint: str = "", line: int | None = None) -> dict:
    return {"type": kind, "message": message[:2000], "hint": hint,
            "line": line, "traceback": ""}


def _result(status: str, case: dict, mode: str, started: float, *,
            error: dict | None = None, record: dict | None = None) -> dict:
    return {"status": status, "passed": int(bool(record and record.get("passed"))),
            "total": 1, "cases": [record] if record else [], "error": error,
            "duration_ms": round((time.monotonic() - started) * 1000), "mode": mode,
            "execution_mode": "function" if "args" in case else "stdin"}


def _missing(case: dict, mode: str, started: float, tool: str, hint: str) -> dict:
    return _result("missing_dependency", case, mode, started,
                   error=_detail("CompilerNotFound", f"找不到 {tool}，无法运行这段代码。", hint))


def _bounded_process(command: list[str], cwd: Path, stdin: bytes = b"",
                     timeout: float = RUN_TIMEOUT, env: dict | None = None) -> tuple[str, bytes, bytes, int | None]:
    """Return (state, stdout, stderr, exit code), bounding both child pipes."""
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, cwd=str(cwd), env=env,
                               creationflags=flags)
    buffers = {"stdout": bytearray(), "stderr": bytearray()}
    exceeded = threading.Event()

    def read_pipe(name: str) -> None:
        pipe = getattr(process, name)
        try:
            while True:
                chunk = os.read(pipe.fileno(), 4096)
                if not chunk:
                    break
                room = MAX_OUTPUT_BYTES - len(buffers[name])
                buffers[name].extend(chunk[:max(room, 0)])
                if len(chunk) > room:
                    exceeded.set()
                    process.kill()
                    break
        except (OSError, ValueError):
            pass

    def write_input() -> None:
        try:
            if stdin:
                process.stdin.write(stdin)
                process.stdin.flush()
        except (BrokenPipeError, OSError, ValueError):
            pass
        finally:
            try:
                process.stdin.close()
            except (OSError, ValueError):
                pass

    readers = [threading.Thread(target=read_pipe, args=(name,), daemon=True)
               for name in buffers]
    for reader in readers:
        reader.start()
    writer = threading.Thread(target=write_input, daemon=True)
    writer.start()
    state = "ok"
    try:
        process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        state = "timeout"
        process.kill()
        process.wait(timeout=3)
    finally:
        for reader in readers:
            reader.join(timeout=1)
        writer.join(timeout=1)
        for pipe in (process.stdin, process.stdout, process.stderr):
            if pipe and not pipe.closed:
                pipe.close()
    if exceeded.is_set():
        state = "output_limit"
    return state, bytes(buffers["stdout"]), bytes(buffers["stderr"]), process.returncode


def _source_line(text: str, filename: str) -> int | None:
    escaped = re.escape(filename)
    match = re.search(rf"{escaped}(?:\((\d+)(?:,\d+)?\)|:(\d+)(?::\d+)?)", text)
    if match:
        return int(match.group(1) or match.group(2))
    # Python tracebacks use: File "C:\...\main.py", line 12
    python_match = re.search(rf'{escaped}"?, line (\d+)', text)
    return int(python_match.group(1)) if python_match else None


def _runtime_line(text: str, filename: str | None, source_lines: int | None) -> int | None:
    if not filename or not source_lines:
        return None
    # Go only emits source locations for a panic stack. Node locations are
    # useful when it emits an exception; ordinary process exits have no line.
    if filename == "main.go" and "panic:" not in text and "fatal error:" not in text:
        return None
    if filename in {"main.js", "main.ts"} and not re.search(r"(?m)(?:^|\s)(?:\w*Error|Exception):", text):
        return None
    line = _source_line(text, filename)
    return line if line is not None and 1 <= line <= source_lines else None


def _compiler_failure(case: dict, mode: str, started: float, state: str,
                      stdout: bytes, stderr: bytes, filename: str) -> dict:
    diagnostic = (stderr or stdout).decode("utf-8", errors="replace").strip()
    if state == "timeout":
        return _result("timeout", case, mode, started,
                       error=_detail("CompileTimeout", f"编译超过 {COMPILE_TIMEOUT} 秒，已停止。",
                                     "缩短代码或检查编译器是否正常运行。"))
    if state == "output_limit":
        return _result("runtime_error", case, mode, started,
                       error=_detail("OutputLimitExceeded", "编译器输出过多，已停止。", "先处理最前面的编译错误。"))
    return _result("syntax_error", case, mode, started,
                   error=_detail("CompileError", diagnostic or "编译失败。",
                                 "根据编译器报错行检查语法与类型。",
                                 _source_line(diagnostic, filename)))


def _program_result(case: dict, mode: str, started: float, state: str,
                    stdout: bytes, stderr: bytes, returncode: int | None,
                    source_filename: str | None = None, source_lines: int | None = None) -> dict:
    actual = stdout.decode("utf-8", errors="replace")
    error_output = stderr.decode("utf-8", errors="replace")
    record = {"passed": False, "stdin": case["stdin"], "expected": case.get("expected"),
              "actual": actual, "stdout": actual, "stderr": error_output,
              "duration_ms": round((time.monotonic() - started) * 1000, 2)}
    if case.get("custom"):
        record["custom"] = True
    if state == "timeout":
        detail = _detail("TimeoutError", "程序运行超过 12 秒，已停止。", "检查无限循环和等待输入的位置。")
        record["error"] = detail
        return _result("timeout", case, mode, started, error=detail, record=record)
    if state == "output_limit" or len(actual) > MAX_STDOUT_CHARS or len(error_output) > MAX_STDOUT_CHARS:
        detail = _detail("OutputLimitExceeded", "程序输出超过上限，已停止。", "减少打印内容并检查循环。")
        record["error"] = detail
        return _result("runtime_error", case, mode, started, error=detail, record=record)
    if returncode:
        detail = _detail("ProcessExit", error_output.strip() or f"程序退出，退出码 {returncode}。",
                         "查看标准错误输出，检查输入和报错行。",
                         _runtime_line(error_output, source_filename, source_lines))
        record["error"] = detail
        return _result("runtime_error", case, mode, started, error=detail, record=record)
    if case.get("custom"):
        record["passed"] = True
        record["label"] = "执行成功"
    else:
        record["passed"], hint = compare_stdout(actual, case["expected"])
        if hint:
            record["hint"] = hint
    return _result("accepted" if record["passed"] else "wrong_answer",
                   case, mode, started, record=record)


def _typescript_compiler() -> list[str] | None:
    node = shutil.which("node")
    local = ROOT / "node_modules" / "typescript" / "bin" / "tsc"
    if node and local.is_file():
        return [node, str(local)]
    compiler = shutil.which("tsc")
    return [compiler] if compiler else None


def _c_compiler() -> tuple[list[str], str] | None:
    for name in ("gcc", "clang", "cc"):
        path = shutil.which(name)
        if path:
            return [path], "gnu"
    wheel_zig = ROOT / ".tools" / "zigpy" / "ziglang" / "zig.exe"
    if wheel_zig.is_file():
        return [str(wheel_zig), "cc"], "gnu"
    for zig in sorted((ROOT / ".tools").glob("zig-*/zig.exe"), reverse=True):
        if zig.is_file():
            return [str(zig), "cc"], "gnu"
    zig_path = shutil.which("zig")
    if zig_path:
        return [zig_path, "cc"], "gnu"
    path = shutil.which("cl")
    return ([path], "msvc") if path else None


def _go_compiler() -> str | None:
    portable = ROOT / ".tools" / "go" / "bin" / "go.exe"
    return shutil.which("go") or (str(portable) if portable.is_file() else None)


def _run_javascript_script(code: str, case: dict, mode: str, started: float) -> dict:
    node = shutil.which("node")
    if not node:
        return _missing(case, mode, started, "Node.js", "安装 Node.js 并确保 node 命令在 PATH 中。")
    with tempfile.TemporaryDirectory(prefix="pystep-scratch-") as directory:
        work = Path(directory)
        source = work / "main.js"
        source.write_text(code, encoding="utf-8")
        try:
            state, stdout, stderr, returncode = _bounded_process(
                [node, str(source)], work, stdin=case["stdin"].encode("utf-8"),
                timeout=RUN_TIMEOUT)
        except OSError as exc:
            return _result("runtime_error", case, mode, started,
                           error=_detail("ProcessStartError", str(exc), "确认 Node.js 已安装并可执行。"))
        return _program_result(case, mode, started, state, stdout, stderr, returncode,
                               source.name, len(code.splitlines()))


def scratchpad_capabilities() -> dict:
    """Availability for the six selectable languages, without invoking toolchains."""
    node = shutil.which("node")
    languages = {
        "python": {"available": bool(sys.executable)},
        "javascript": {"available": bool(node)},
        "sql": {"available": True},
        "typescript": {"available": bool(node and _typescript_compiler())},
        "go": {"available": bool(_go_compiler())},
        "c": {"available": bool(_c_compiler())},
    }
    reasons = {
        "javascript": "需要安装 Node.js。",
        "typescript": "需要 Node.js 与 TypeScript 编译器；在平台目录运行 npm install。",
        "go": "需要安装 Go 工具链。",
        "c": "需要安装 GCC、Clang、MSVC 或 Zig C 编译器。",
    }
    for name, reason in reasons.items():
        if not languages[name]["available"]:
            languages[name]["reason"] = reason
    return languages


def _run_compiled(code: str, case: dict, mode: str, language: str,
                  execution_mode: str, started: float) -> dict:
    if language == "typescript":
        compiler = _typescript_compiler()
        if not compiler:
            return _missing(case, mode, started, "TypeScript 编译器",
                            "在平台目录运行 npm install，或安装 Node.js 和 TypeScript 编译器 tsc。")
        if execution_mode == "stdin" and not shutil.which("node"):
            return _missing(case, mode, started, "Node.js", "安装 Node.js 后重启平台。")
    elif language == "go":
        path = _go_compiler()
        if not path:
            return _missing(case, mode, started, "Go 工具链", "安装 Go 并确保 go 命令在 PATH 中。")
    else:
        c_tool = _c_compiler()
        if not c_tool:
            return _missing(case, mode, started, "C 编译器", "安装 GCC、Clang 或 MSVC，并把编译器加入 PATH。")
    with tempfile.TemporaryDirectory(prefix="pystep-scratch-") as directory:
        work = Path(directory)
        env = os.environ.copy()
        env.update(PYTHONIOENCODING="utf-8", GOTOOLCHAIN="local", GOWORK="off", GO111MODULE="off")
        if language == "typescript":
            source = work / "main.ts"
            output = work / "main.js"
            source.write_text(code, encoding="utf-8")
            command = compiler + [str(source), "--pretty", "false", "--target", "es2022",
                                  "--module", "commonjs", "--skipLibCheck", "--noEmitOnError",
                                  "--sourceMap", "--outDir", str(work)]
            node_types = ROOT / "node_modules" / "@types" / "node"
            if node_types.is_dir():
                command += ["--types", "node", "--typeRoots", str(node_types.parent)]
        elif language == "go":
            source = work / "main.go"
            output = work / ("main.exe" if os.name == "nt" else "main")
            source.write_text(code, encoding="utf-8")
            command = [path, "build", "-o", str(output), str(source)]
        else:
            source = work / "main.c"
            output = work / ("main.exe" if os.name == "nt" else "main")
            source.write_text(code, encoding="utf-8")
            compiler_path, kind = c_tool
            if kind == "msvc":
                command = compiler_path + ["/nologo", "/utf-8", str(source), f"/Fe:{output}"]
            else:
                command = compiler_path + [str(source), "-O0", "-o", str(output)]
        try:
            state, stdout, stderr, returncode = _bounded_process(command, work,
                                                                   timeout=COMPILE_TIMEOUT, env=env)
        except OSError as exc:
            return _missing(case, mode, started, command[0], str(exc))
        if state != "ok" or returncode != 0 or not output.is_file():
            return _compiler_failure(case, mode, started, state, stdout, stderr, source.name)
        if language == "typescript" and execution_mode == "function":
            remaining = max(0.1, RUN_TIMEOUT)
            javascript = "var exports = {}; var module = {exports};\n" + output.read_text(encoding="utf-8")
            result = execute(javascript, [case], mode=mode,
                             language="javascript", execution_mode="function", timeout=remaining)
            # The VM reports generated JavaScript lines, which do not map to
            # the learner's TypeScript source without a VM source-map consumer.
            # Keep the diagnostic but do not underline the wrong source line.
            if isinstance(result.get("error"), dict):
                result["error"]["line"] = None
            for record in result.get("cases", []):
                if isinstance(record.get("error"), dict):
                    record["error"]["line"] = None
            result["duration_ms"] = round((time.monotonic() - started) * 1000)
            return result
        run_command = ([shutil.which("node"), "--enable-source-maps", str(output)]
                       if language == "typescript" else [str(output)])
        try:
            state, stdout, stderr, returncode = _bounded_process(run_command, work,
                                                                   stdin=case["stdin"].encode("utf-8"),
                                                                   timeout=RUN_TIMEOUT, env=env)
        except OSError as exc:
            return _result("runtime_error", case, mode, started,
                           error=_detail("ProcessStartError", str(exc), "确认运行环境已安装并可执行。"))
        return _program_result(case, mode, started, state, stdout, stderr, returncode,
                               source.name if language in {"go", "typescript"} else None,
                               len(code.splitlines()))


def execute_scratchpad_language(code: str, case: dict, mode: str,
                                language: str, execution_mode: str) -> dict:
    """Return the same result envelope as runner.execute for optional languages."""
    started = time.monotonic()
    if language == "sql" and execution_mode == "function":
        sql_case = {key: value for key, value in case.items() if key != "setup_sql"}
        if not sql_case.get("args"):
            sql_case["args"] = [{}]
        return execute(code, [sql_case], mode=mode, language="sql",
                       setup_sql=case.get("setup_sql", ""), execution_mode="function")
    if language == "javascript" and execution_mode == "stdin":
        return _run_javascript_script(code, case, mode, started)
    if language in {"typescript", "go", "c"}:
        return _run_compiled(code, case, mode, language, execution_mode, started)
    raise ValueError(f"不支持的运行语言：{language}")


# --- Multi-file projects (AI workbench main.py + main_test.py) ----------------

FILE_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}\Z")
FILE_SUFFIXES = {"python": (".py",), "javascript": (".js",), "typescript": (".ts",)}
MAX_FILES = 8
MAX_FILE_CHARS = 64000
MAX_FILES_TOTAL_CHARS = 160000


def _project_error(kind: str, message: str, *, filename: str | None = None,
                   line: int | None = None, hint: str = "") -> dict:
    return {"type": kind, "message": message[:4000],
            "hint": hint or "检查文件名、语法和 import 路径后重试。",
            "line": line, "file": filename, "traceback": ""}


def _validate_project(files, entry, language: str, stdin: str, expected) -> list[str]:
    if not isinstance(files, list) or not 1 <= len(files) <= MAX_FILES:
        raise ValueError(f"文件数量必须是 1 到 {MAX_FILES} 个。")
    suffixes = FILE_SUFFIXES[language]
    names: list[str] = []
    total = 0
    for item in files:
        if not isinstance(item, dict):
            raise ValueError("每个文件都需要 name 和 content。")
        name, content = item.get("name"), item.get("content")
        if (not isinstance(name, str) or not FILE_NAME.fullmatch(name)
                or Path(name).name != name or not name.endswith(suffixes)):
            raise ValueError(f"文件名不合法；只能使用字母、数字、下划线、点和短横线，"
                             f"且后缀需为 {suffixes[0]}。")
        if name in names:
            raise ValueError(f"文件名重复：{name}。")
        if not isinstance(content, str) or len(content) > MAX_FILE_CHARS:
            raise ValueError(f"{name} 的内容必须是字符串，且不能超过 {MAX_FILE_CHARS} 字符。")
        names.append(name)
        total += len(content)
    if total > MAX_FILES_TOTAL_CHARS:
        raise ValueError("所有文件合计过长，请缩小测试后重试。")
    if entry not in names:
        raise ValueError("运行入口必须是已列出的文件。")
    if not isinstance(stdin, str) or len(stdin.encode("utf-8")) > 64 * 1024:
        raise ValueError("标准输入必须是字符串，且不能超过 64 KB。")
    if expected is not None and (not isinstance(expected, str) or len(expected) > MAX_STDOUT_CHARS):
        raise ValueError(f"预期输出必须是字符串，且不能超过 {MAX_STDOUT_CHARS} 字符。")
    return names


PROJECT_FRAME = re.compile(r'File "([^"]+)", line (\d+)')


def _locate_project_error(text: str, names: list[str], entry: str) -> tuple[str | None, int | None]:
    # Python prints one frame per call; the deepest frame is the real failure.
    for path, line in reversed(PROJECT_FRAME.findall(text)):
        base = Path(path).name
        if base in names:
            return base, int(line)
    ordered = [entry] + [name for name in names if name != entry]
    for name in ordered:
        line = _source_line(text, name)
        if line is not None:
            return name, line
    return None, None


def _project_result(case: dict, started: float, state: str, stdout: bytes, stderr: bytes,
                    returncode: int | None, names: list[str], entry: str,
                    pytest_mode: bool = False) -> dict:
    actual = stdout.decode("utf-8", errors="replace")
    error_output = stderr.decode("utf-8", errors="replace")
    record = {"passed": False, "stdin": case["stdin"], "expected": case.get("expected"),
              "actual": actual, "stdout": actual, "stderr": error_output,
              "duration_ms": round((time.monotonic() - started) * 1000, 2)}
    if case.get("expected") is None:
        record["custom"] = True

    def payload(status: str, error: dict | None = None) -> dict:
        return {"status": status, "passed": int(status in {"executed", "matched"}),
                "total": 1, "cases": [record], "error": error,
                "duration_ms": round((time.monotonic() - started) * 1000),
                "mode": "run", "execution_mode": "stdin",
                "stdout": actual, "stderr": error_output,
                "exit_code": returncode, "entry": entry}

    if state == "timeout":
        error = _project_error("TimeoutError", "程序运行超过 12 秒，已停止。", filename=entry,
                               hint="检查无限循环和等待输入的位置。")
        record["error"] = error
        return payload("timeout", error)
    if state == "output_limit" or len(actual) > MAX_STDOUT_CHARS or len(error_output) > MAX_STDOUT_CHARS:
        error = _project_error("OutputLimitExceeded", "程序输出超过上限，已停止。",
                               hint="减少打印内容并检查循环。")
        record["error"] = error
        return payload("runtime_error", error)
    if pytest_mode and returncode == 1:
        filename, line = _locate_project_error(actual + "\n" + error_output, names, entry)
        error = _project_error("TestFailure", (actual + "\n" + error_output).strip()[-4000:],
                               filename=filename, line=line,
                               hint="阅读 pytest 输出的断言差异，修正 main 后再运行。")
        record["error"] = error
        return payload("test_failed", error)
    if returncode:
        filename, line = _locate_project_error(error_output or actual, names, entry)
        kind = "SyntaxError" if re.search(r"(SyntaxError|IndentationError|TabError)", error_output) else "ProcessExit"
        error = _project_error(kind, error_output.strip() or f"程序退出，退出码 {returncode}。",
                               filename=filename, line=line,
                               hint="按标准错误里的文件和行号检查代码；导入的文件也必须存在。")
        record["error"] = error
        return payload("syntax_error" if kind == "SyntaxError" else "runtime_error", error)
    if pytest_mode:
        record["passed"] = True
        record["label"] = "测试通过"
        return payload("executed")
    if case.get("expected") is None:
        record["passed"] = True
        record["label"] = "执行成功"
        return payload("executed")
    passed, hint = compare_stdout(actual, case["expected"])
    record["passed"] = passed
    if hint:
        record["hint"] = hint
    return payload("matched" if passed else "mismatch")


PYTEST_MARKER = re.compile(r"(?m)^\s*(?:import pytest|from pytest)\b|^\s*(?:def test_|class Test)")


def _uses_pytest(files) -> bool:
    return any(PYTEST_MARKER.search(item["content"]) for item in files)


def execute_files(files, entry, *, stdin: str = "", expected=None, language: str = "python") -> dict:
    """Run a small learner project from several files in one temporary folder."""
    started = time.monotonic()
    if language not in FILE_SUFFIXES:
        raise ValueError("多文件运行目前支持 Python、JavaScript 和 TypeScript。")
    names = _validate_project(files, entry, language, stdin, expected)
    case = {"stdin": stdin, "expected": expected}
    with tempfile.TemporaryDirectory(prefix="pystep-project-") as directory:
        work = Path(directory)
        for item in files:
            (work / item["name"]).write_text(item["content"], encoding="utf-8")
        env = os.environ.copy()
        env.update(PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1",
                   GOTOOLCHAIN="local", GOWORK="off", GO111MODULE="off")
        pytest_mode = language == "python" and _uses_pytest(files)
        if language == "python":
            if pytest_mode:
                if importlib.util.find_spec("pytest") is None:
                    return _missing(case, "run", started, "pytest",
                                    "测试文件使用 pytest；请先运行 python -m pip install pytest。")
                command = [sys.executable, "-m", "pytest", entry, "-q", "--tb=short",
                           "--color=no", "-p", "no:cacheprovider", "-p", "no:warnings"]
            else:
                command = [sys.executable, "-X", "utf8", entry]
        elif language == "javascript":
            node = shutil.which("node")
            if not node:
                return _missing(case, "run", started, "Node.js", "安装 Node.js 并确保 node 命令在 PATH 中。")
            command = [node, entry]
        else:
            compiler = _typescript_compiler()
            node = shutil.which("node")
            if not compiler or not node:
                return _missing(case, "run", started, "TypeScript 编译器",
                                "在平台目录运行 npm install，并安装 Node.js。")
            sources = [str(work / name) for name in names]
            compile_command = compiler + sources + [
                "--pretty", "false", "--target", "es2022", "--module", "commonjs",
                "--skipLibCheck", "--noEmitOnError", "--sourceMap", "--outDir", str(work)]
            try:
                state, out, err, code = _bounded_process(compile_command, work,
                                                         timeout=COMPILE_TIMEOUT, env=env)
            except OSError as exc:
                return _missing(case, "run", started, compiler[0], str(exc))
            if state != "ok" or code != 0:
                return _compiler_failure(case, "run", started, state, out, err, entry)
            command = [node, "--enable-source-maps", str(work / (entry[:-3] + ".js"))]
        try:
            state, stdout, stderr, returncode = _bounded_process(
                command, work, stdin=stdin.encode("utf-8"), timeout=RUN_TIMEOUT, env=env)
        except OSError as exc:
            return _result("runtime_error", case, "run", started,
                           error=_project_error("ProcessStartError", str(exc)))
        return _project_result(case, started, state, stdout, stderr, returncode, names,
                               entry, pytest_mode=pytest_mode)
