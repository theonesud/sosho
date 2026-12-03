import asyncio
import os
import shutil
import subprocess
import uuid
from collections.abc import Iterator

import httpx
import pytest
from api_support import dump, parse_events
from code_support import code_workflow
from pydantic import JsonValue
from sosho_flow import RunDetail
from sosho_flow.agent_executor import run_folder
from sosho_flow.code_sandbox import Sandbox, run_in_container
from sosho_flow.errors import NodeError
from sosho_flow.host_settings import HostSettings

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_FLOW_URL", "http://127.0.0.1:3100")
RUN_SECONDS = 120
pytestmark = pytest.mark.integration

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


@pytest.fixture
def live() -> Iterator[httpx.Client]:
    if shutil.which("docker") is None:
        pytest.skip("Docker is not installed.")
    require_service("flow-api", f"{FLOW_URL}/health")
    token = os.environ.get("SOSHO_ENGINE_API_TOKEN", "") or container_env(
        "flow-api", "SOSHO_FLOW_API_TOKEN"
    )
    if not token:
        pytest.skip("The flow token is not set. Run make setup, then make up.")
    with httpx.Client(
        base_url=FLOW_URL, headers={"Authorization": f"Bearer {token}"}, timeout=30.0
    ) as client:
        yield client


def run_code(
    live: httpx.Client, code: str, inputs: dict[str, JsonValue], item: str = "code:inline"
) -> RunDetail:
    workflow_id = f"code_{uuid.uuid4().hex[:12]}"
    settings: dict[str, JsonValue] = {"code": code}
    if item != "code:inline":
        saved = live.post(
            "/library/code",
            json={"id": item.removeprefix("code:"), "name": "Live", "code": code},
        )
        assert saved.status_code == 201, saved.text
        settings = {"version": saved.json()["version"]}
    workflow = code_workflow(workflow_id, item, settings, code)
    assert live.post("/workflows", json={"id": workflow_id, "name": "code"}).status_code == 201
    body = {"workflow": dump(workflow), "base_version": 0}
    saved_workflow = live.post(f"/workflows/{workflow_id}/versions", json=body)
    assert saved_workflow.status_code == 201, saved_workflow.text
    assert saved_workflow.json()["problems"] == []
    started = live.post(f"/workflows/{workflow_id}/runs", json={"inputs": inputs})
    assert started.status_code == 202, started.text
    run_id = started.json()["run_id"]
    with live.stream("GET", f"/runs/{run_id}/events", timeout=RUN_SECONDS) as response:
        parse_events("".join(response.iter_text()))
    return RunDetail.model_validate(live.get(f"/runs/{run_id}").json())


def test_library_code_with_numpy_and_pandas_runs_through_api_and_worker(
    live: httpx.Client,
) -> None:
    item = f"code:avg_{uuid.uuid4().hex[:8]}"
    detail = run_code(live, AVERAGE, {"xs": [1, 2, 6]}, item)
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"result": 3.0}
    again = run_code(live, AVERAGE, {"xs": [2, 4], "scale": 10}, item)
    assert again.run.outputs == {"result": 30.0}


def test_typed_dict_return_gives_one_output_for_each_field(live: httpx.Client) -> None:
    detail = run_code(live, PERSON, {"name": "ada", "age": 36})
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"name": "ADA", "age": 37}


def test_network_is_blocked_and_gives_a_clean_node_error(live: httpx.Client) -> None:
    detail = run_code(live, NETWORK, {"url": "http://example.com"})
    assert detail.run.status == "failed"
    assert detail.run.failed_node == "code"
    assert detail.run.error is not None
    assert detail.run.error.startswith("Node code: requests.exceptions.ConnectionError")
    assert "Traceback" not in detail.run.error


def test_python_exception_becomes_a_node_failure_with_the_last_traceback_line(
    live: httpx.Client,
) -> None:
    detail = run_code(live, BROKEN, {"a": 7})
    assert detail.run.status == "failed"
    assert detail.run.error == "Node code: ValueError: bad value 7"
    node = next(n for n in detail.node_runs if n.node_id == "code")
    assert node.status == "failed"
    assert node.error == detail.run.error


def test_code_writes_a_file_that_the_host_finds_in_the_run_folder(live: httpx.Client) -> None:
    code = (
        "def save(text: str) -> str:\n"
        "    open('made.txt', 'w').write(text)\n"
        "    return open('/work/made.txt').read()\n"
    )
    detail = run_code(live, code, {"text": "from code"})
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"result": "from code"}
    folder = run_folder(HostSettings().runs_dir, detail.run.id)
    assert (folder / "made.txt").read_text() == "from code"


def test_code_reads_and_writes_files_in_the_run_folder() -> None:
    settings = HostSettings()
    folder = run_folder(settings.runs_dir, f"test-{uuid.uuid4().hex}")
    folder.mkdir(parents=True)
    try:
        (folder / "in.csv").write_text("x\n1\n2\n")
        code = (
            "import pandas as pd\n"
            "def total() -> int:\n"
            "    frame = pd.read_csv('in.csv')\n"
            "    frame.to_csv('out.csv', index=False)\n"
            "    return int(frame['x'].sum())\n"
        )
        result = asyncio.run(
            run_in_container(Sandbox(settings.code_image, folder), code, "total", {})
        )
        assert result == 3
        assert (folder / "out.csv").read_text() == "x\n1\n2\n"
    finally:
        shutil.rmtree(folder)


def test_code_that_sleeps_past_the_timeout_fails_cleanly_and_the_container_is_removed() -> None:
    settings = HostSettings()
    name = f"flow-code-test-{uuid.uuid4().hex}"
    folder = run_folder(settings.runs_dir, f"test-{uuid.uuid4().hex}")
    folder.mkdir(parents=True)
    code = "import time\ndef nap() -> int:\n    time.sleep(60)\n    return 1\n"
    try:
        with pytest.raises(NodeError, match=r"The code ran longer than 2 seconds\."):
            asyncio.run(
                run_in_container(
                    Sandbox(settings.code_image, folder, seconds=2, name=name), code, "nap", {}
                )
            )
    finally:
        shutil.rmtree(folder)
    listed = subprocess.run(  # noqa: S603
        ["/usr/bin/docker", "ps", "--all", "--quiet", "--filter", f"name={name}"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert listed.stdout.strip() == ""
