import json
import os
import queue
import shutil
import subprocess
import threading
from pathlib import Path
from typing import IO

import pytest
from pydantic import BaseModel

from backend.tests.conftest import ROOT

pytestmark = pytest.mark.live

START_TIMEOUT_SECONDS = 120.0
CALL_TIMEOUT_SECONDS = 60.0


class ServerSpec(BaseModel):
    command: str
    args: list[str]


class McpConfig(BaseModel):
    mcpServers: dict[str, ServerSpec]  # noqa: N815 - key name comes from the MCP config format.


class Reply(BaseModel):
    id: int | None = None
    result: object = None
    error: object = None


class Tool(BaseModel):
    name: str


class ToolList(BaseModel):
    tools: list[Tool]


class ToolResult(BaseModel):
    content: list[dict[str, object]]
    isError: bool = False  # noqa: N815 - key name comes from the MCP protocol.


def pump(stream: IO[str], lines: "queue.Queue[str]") -> None:
    for line in stream:
        lines.put(line)


class McpClient:
    def __init__(self, spec: ServerSpec, env: dict[str, str], cwd: Path) -> None:
        exe = shutil.which(spec.command)
        if exe is None:
            pytest.fail(f"{spec.command} not found on PATH")
        self._proc = subprocess.Popen(  # noqa: S603
            [exe, *spec.args],
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        assert self._proc.stdout is not None
        self._lines: queue.Queue[str] = queue.Queue()
        threading.Thread(target=pump, args=(self._proc.stdout, self._lines), daemon=True).start()
        self._next_id = 0

    def request(self, method: str, params: dict[str, object], timeout: float) -> object:
        self._next_id += 1
        self._send({"jsonrpc": "2.0", "id": self._next_id, "method": method, "params": params})
        while True:
            reply = Reply.model_validate_json(self._lines.get(timeout=timeout))
            if reply.id == self._next_id:
                assert reply.error is None, f"{method} failed: {reply.error}"
                return reply.result

    def initialize(self) -> None:
        params: dict[str, object] = {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "sosho-tests", "version": "0.0.0"},
        }
        self.request("initialize", params, START_TIMEOUT_SECONDS)
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def tool_names(self) -> set[str]:
        result = ToolList.model_validate(self.request("tools/list", {}, CALL_TIMEOUT_SECONDS))
        return {tool.name for tool in result.tools}

    def call(self, name: str, arguments: dict[str, object]) -> ToolResult:
        params: dict[str, object] = {"name": name, "arguments": arguments}
        return ToolResult.model_validate(self.request("tools/call", params, CALL_TIMEOUT_SECONDS))

    def close(self) -> None:
        self._proc.terminate()
        try:
            self._proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self._proc.kill()

    def _send(self, message: dict[str, object]) -> None:
        assert self._proc.stdin is not None
        self._proc.stdin.write(json.dumps(message) + "\n")
        self._proc.stdin.flush()


def playwright_spec() -> ServerSpec:
    config = McpConfig.model_validate_json((ROOT / ".mcp.json").read_text())
    return config.mcpServers["playwright"]


def text_of(result: ToolResult) -> str:
    return " ".join(str(part.get("text", "")) for part in result.content)


def step_dockerfile_matches_dependency() -> None:
    npm = shutil.which("npm")
    if npm is None:
        pytest.fail("npm not found on PATH")
    mcp = next(arg for arg in playwright_spec().args if arg.startswith("@playwright/mcp@"))
    result = subprocess.run(  # noqa: S603
        [npm, "view", mcp, "dependencies.playwright"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, f"npm registry not reachable: {result.stderr.strip()}"
    dockerfile = (ROOT / "docker" / "Dockerfile.pi").read_text()
    assert f"playwright@{result.stdout.strip()} install" in dockerfile


def step_server_opens_a_page(tmp_path: Path) -> None:
    client = McpClient(playwright_spec(), dict(os.environ), tmp_path)
    try:
        client.initialize()
        assert {"browser_navigate", "browser_snapshot"} <= client.tool_names()
        page = "data:text/html,<title>sosho</title><h1>heron-page</h1>"
        opened = client.call("browser_navigate", {"url": page})
    finally:
        client.close()
    assert not opened.isError, text_of(opened)
    assert "heron-page" in text_of(opened)


def test_playwright_mcp_journey(tmp_path: Path) -> None:
    step_dockerfile_matches_dependency()
    step_server_opens_a_page(tmp_path)
