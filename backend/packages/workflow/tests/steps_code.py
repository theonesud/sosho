import json
import os
import subprocess
import sys
from pathlib import Path

from backend.common.paths import REPO_ROOT
from backend.packages.workflow.host.code.sandbox import CODE_TIMEOUT_SECONDS, docker_argv

RUNNER = REPO_ROOT / "docker" / "workflow_code_runner.py"
DOUBLE = "def f(a: int) -> int:\n    return a * 2\n"


def run_runner(code: str, function: str, inputs: dict[str, object]) -> dict[str, object]:
    request = json.dumps({"code": code, "function": function, "inputs": inputs})
    done = subprocess.run(  # noqa: S603
        [sys.executable, "-I", str(RUNNER)],
        input=request,
        capture_output=True,
        text=True,
        check=True,
    )
    reply: dict[str, object] = json.loads(done.stdout)
    return reply


def step_runner_returns_json_and_keeps_prints_out_of_the_reply() -> None:
    code = "def f(a: int, b: int = 2) -> int:\n    print('noise')\n    return a * b\n"
    assert run_runner(code, "f", {"a": 4}) == {"ok": True, "result": 8}


def step_runner_reports_the_last_traceback_line_of_an_exception() -> None:
    code = "def f(a: int) -> int:\n    raise ValueError('boom')\n"
    assert run_runner(code, "f", {"a": 0}) == {"ok": False, "error": "ValueError: boom"}
    syntax = run_runner("def f(:\n", "f", {})
    assert syntax["ok"] is False
    assert str(syntax["error"]).startswith("SyntaxError")


def step_runner_refuses_a_result_that_is_not_json() -> None:
    reply = run_runner("def f() -> int:\n    return object()\n", "f", {})
    assert reply["ok"] is False
    assert "not JSON" in str(reply["error"])


def step_docker_argv_is_exact() -> None:
    folder = Path("/runs/workflow/r1")
    argv = docker_argv("sosho-workflow-code:latest", "workflow-code-1", folder)
    assert argv == [
        "docker",
        "run",
        "--rm",
        "--interactive",
        "--name",
        "workflow-code-1",
        "--pull",
        "never",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=64m",  # noqa: S108
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--user",
        f"{os.getuid()}:{os.getgid()}",
        "--volume",
        f"{folder}:/work:rw",
        "--workdir",
        "/work",
        "--env",
        "HOME=/tmp",
        "--pids-limit",
        "256",
        "--memory",
        "4g",
        "--memory-swap",
        "4g",
        "--cpus",
        "4",
        "sosho-workflow-code:latest",
    ]
    assert argv.count("--volume") == 1
    assert "--mount" not in argv
    assert CODE_TIMEOUT_SECONDS == 1800.0
