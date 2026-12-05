import asyncio
import subprocess
import time
import uuid
from pathlib import Path

import pytest
from code_support import code_workflow
from live_support import require_tool
from live_workflow import Live
from pydantic import JsonValue
from runner_support import convert, end_node, start_node, wire

from backend.database.workflow.records import RunDetail
from backend.packages.workflow.domain.derive import Derived, derive_ports
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import FunctionNode, FunctionSettings, Node, Workflow
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import NamedType, TextType
from backend.packages.workflow.engine.paths import run_folder
from backend.packages.workflow.host.code.sandbox import Sandbox, run_in_container
from backend.packages.workflow.host.settings import HostSettings
from backend.packages.workflow.library.resolver import LibraryResolver

AVERAGE = """
import numpy as np
import pandas as pd

def mean(xs: list[float], scale: float = 1.0) -> float:
    frame = pd.DataFrame({"x": xs})
    return float(np.mean(frame["x"])) * scale
"""
PERSON = """
from typing import TypedDict

class Person(TypedDict):
    name: str
    age: int

def make(name: str, age: int) -> Person:
    return {"name": name.upper(), "age": age + 1}
"""
NETWORK = """
import requests

def fetch(url: str) -> str:
    return requests.get(url, timeout=5).text
"""
BROKEN = "def boom(a: int) -> int:\n    raise ValueError(f'bad value {a}')\n"
WRITER = (
    "def save(text: str) -> str:\n"
    "    open('made.txt', 'w').write(text)\n"
    "    return open('/work/made.txt').read()\n"
)
SLOW = "import time\ndef slow(go: str) -> str:\n    time.sleep(10)\n    return 'slow'\n"
FAST = "def fast(go: str) -> int:\n    return 41\n"
CSV_CODE = (
    "import pandas as pd\n"
    "def total() -> int:\n"
    "    frame = pd.read_csv('in.csv')\n"
    "    frame.to_csv('out.csv', index=False)\n"
    "    return int(frame['x'].sum())\n"
)
NAP = "import time\ndef nap() -> int:\n    time.sleep(60)\n    return 1\n"


def run_code(live: Live, label: str, code: str, inputs: dict[str, JsonValue]) -> RunDetail:
    workflow = code_workflow(live.name(label), "code:inline", {"code": code}, code)
    return live.run(workflow, inputs, 120)


def code_node(node_id: str, code: str) -> Node:
    resolver = LibraryResolver(code=lambda item_id, version: code)
    settings = FunctionSettings(item="code:inline", settings={"code": code})
    node = FunctionNode(id=node_id, settings=settings)
    derived = derive_ports(node, resolver)
    assert isinstance(derived, Derived)
    node.inputs, node.outputs = derived.inputs, derived.outputs
    return node


def parallel_workflow(workflow_id: str) -> Workflow:
    resolver = LibraryResolver()
    nodes = [
        start_node(Port(name="go", type=TextType())),
        code_node("slow", SLOW),
        code_node("fast", FAST),
        convert("goer", "number", "text"),
        end_node(NamedType(name="s", type=TextType()), NamedType(name="g", type=TextType())),
    ]
    for node in nodes:
        derived = derive_ports(node, resolver)
        assert isinstance(derived, Derived)
        node.inputs, node.outputs = derived.inputs, derived.outputs
    wires = [
        wire("start", "go", "slow", "go"),
        wire("start", "go", "fast", "go"),
        wire("fast", "result", "goer", "value"),
        wire("slow", "result", "end", "s"),
        wire("goer", "result", "end", "g"),
    ]
    return Workflow(id=workflow_id, nodes=nodes, wires=wires)


def is_running(detail: RunDetail, node_id: str) -> bool:
    started = [r for r in detail.node_runs if r.node_id == "start" and r.status == "done"]
    seen = {r.node_id for r in detail.node_runs}
    return detail.run.status == "running" and bool(started) and node_id not in seen


def wait_status(live: Live, run_id: str, node_id: str, status: str) -> RunDetail:
    detail = live.detail(run_id)
    for _ in range(600):
        detail = live.detail(run_id)
        if status == "running" and is_running(detail, node_id):
            return detail
        if any(r.node_id == node_id and r.status == status for r in detail.node_runs):
            return detail
        time.sleep(0.1)
    seen = [(r.node_id, r.status, r.error) for r in detail.node_runs]
    raise AssertionError(f"Node {node_id} of run {run_id} never reached {status}: {seen}")


def step_runs(live: Live) -> None:
    workflow = code_workflow(live.name("avg"), "code:inline", {"code": AVERAGE}, AVERAGE)
    detail = live.run(workflow, {"xs": [1, 2, 6]}, 120)
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"result": 3.0}
    again = live.wait(live.start(workflow.id, {"xs": [2, 4], "scale": 10}), 120)
    assert again.run.outputs == {"result": 30.0}
    person = run_code(live, "person", PERSON, {"name": "ada", "age": 36})
    assert person.run.status == "done", person.run.error
    assert person.run.outputs == {"name": "ADA", "age": 37}


def step_failures(live: Live) -> None:
    net = run_code(live, "net", NETWORK, {"url": "http://example.com"})
    assert (net.run.status, net.run.failed_node) == ("failed", "code")
    assert net.run.error is not None
    assert net.run.error.startswith("Node code: requests.exceptions.ConnectionError")
    assert "Traceback" not in net.run.error
    broken = run_code(live, "broken", BROKEN, {"a": 7})
    assert broken.run.status == "failed"
    assert broken.run.error == "Node code: ValueError: bad value 7"
    node = next(n for n in broken.node_runs if n.node_id == "code")
    assert (node.status, node.error) == ("failed", broken.run.error)


def step_files(live: Live) -> None:
    detail = run_code(live, "files", WRITER, {"text": "from code"})
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"result": "from code"}
    folder = run_folder(HostSettings().runs_dir, detail.run.id)
    assert (folder / "made.txt").read_text() == "from code"


def step_sandbox_direct(folder: Path) -> None:
    settings = HostSettings()
    folder.mkdir(parents=True)
    (folder / "in.csv").write_text("x\n1\n2\n")
    sandbox = Sandbox(settings.code_image, folder)
    assert asyncio.run(run_in_container(sandbox, CSV_CODE, "total", {})) == 3
    assert (folder / "out.csv").read_text() == "x\n1\n2\n"
    name = f"workflow-code-test-{uuid.uuid4().hex}"
    napper = Sandbox(settings.code_image, folder, seconds=2, name=name)
    with pytest.raises(NodeError, match=r"The code ran longer than 2 seconds\."):
        asyncio.run(run_in_container(napper, NAP, "nap", {}))
    listed = subprocess.run(  # noqa: S603
        [require_tool("docker"), "ps", "--all", "--quiet", "--filter", f"name={name}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert listed.stdout.strip() == ""


def step_rerun_while_running(live: Live) -> None:
    workflow = code_workflow(live.name("slow"), "code:inline", {"code": SLOW}, SLOW)
    live.save(workflow)
    run_id = live.start(workflow.id, {"go": "now"})
    wait_status(live, run_id, "code", "running")
    busy = live.client.post(f"/api/workflow/runs/{run_id}/nodes/code/rerun")
    assert busy.status_code == 422
    assert "still running" in busy.json()["error"]["message"]
    last = live.events(run_id)[-1]
    assert live.detail(run_id).run.status == "done"
    first = live.client.post(f"/api/workflow/runs/{run_id}/nodes/code/rerun")
    assert first.status_code == 202, first.text
    second = live.client.post(f"/api/workflow/runs/{run_id}/nodes/code/rerun")
    assert second.status_code == 409, second.text
    assert [e.attempt for e in live.events(run_id, last.seq)][-1] == 2


def step_parallel(live: Live) -> None:
    workflow = parallel_workflow(live.name("par"))
    live.save(workflow)
    run_id = live.start(workflow.id, {"go": "now"})
    detail = wait_status(live, run_id, "goer", "done")
    assert is_running(detail, "slow")
    done = live.wait(run_id, 120)
    assert done.run.status == "done", done.run.error
    assert done.run.outputs == {"s": "slow", "g": "41"}
