import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

from agent_fixtures import agent
from code_support import code_workflow
from runner_support import convert, end_node, start_node
from sosho_flow import FlowStore, FunctionNode, FunctionSettings, install_store
from sosho_flow.code_sandbox import CODE_TIMEOUT_SECONDS, docker_argv
from sosho_flow.config import HOST_QUEUE, REPO_ROOT
from sosho_flow.node_run import execute_node
from sosho_flow.queues import queue_for

RUNNER = REPO_ROOT / "docker" / "flow_code_runner.py"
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


def test_runner_returns_json_and_keeps_prints_out_of_the_reply() -> None:
    code = "def f(a: int, b: int = 2) -> int:\n    print('noise')\n    return a * b\n"
    assert run_runner(code, "f", {"a": 4}) == {"ok": True, "result": 8}


def test_runner_reports_the_last_traceback_line_of_an_exception() -> None:
    code = "def f(a: int) -> int:\n    raise ValueError('boom')\n"
    assert run_runner(code, "f", {"a": 0}) == {"ok": False, "error": "ValueError: boom"}
    syntax = run_runner("def f(:\n", "f", {})
    assert syntax["ok"] is False
    assert str(syntax["error"]).startswith("SyntaxError")


def test_runner_refuses_a_result_that_is_not_json() -> None:
    reply = run_runner("def f() -> int:\n    return object()\n", "f", {})
    assert reply["ok"] is False
    assert "not JSON" in str(reply["error"])


def test_docker_argv_is_exact() -> None:
    folder = Path("/runs/flow/r1")
    argv = docker_argv("sosho-flow-code:latest", "flow-code-1", folder)
    assert argv == [
        "docker",
        "run",
        "--rm",
        "--interactive",
        "--name",
        "flow-code-1",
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
        "sosho-flow-code:latest",
    ]
    assert argv.count("--volume") == 1
    assert "--mount" not in argv
    assert CODE_TIMEOUT_SECONDS == 1800.0


def code_node(item: str, settings: dict[str, object]) -> FunctionNode:
    return FunctionNode(
        id="c", settings=FunctionSettings.model_validate({"item": item, "settings": settings})
    )


def test_code_nodes_route_to_the_host_queue_and_other_functions_do_not() -> None:
    assert queue_for(code_node("code:inline", {"code": "x"})) == HOST_QUEUE == "flow_host"
    assert queue_for(code_node("code:demo", {"version": 1})) == HOST_QUEUE
    others = [start_node(), end_node(), convert("c", "number", "text"), agent("decision", [])]
    assert [queue_for(node) for node in others] == [None, None, None, HOST_QUEUE]


def test_code_node_refuses_to_run_outside_the_host_worker(tmp_path: Path) -> None:
    store = FlowStore(f"sqlite:///{tmp_path}/flow.sqlite")
    store.create_tables()
    install_store(store)
    node = code_workflow("w", "code:inline", {"code": DOUBLE}, DOUBLE).nodes[1]
    record = asyncio.run(execute_node("r", node, {"a": 1}, 1))
    assert record.status == "failed"
    assert record.error == "Node code: Code nodes run only in the flow host worker."
    store.close()
