import asyncio
import os
import uuid
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
from agent_fixtures import agent, write_skill
from api_support import dump, parse_events
from pydantic import JsonValue, SecretStr
from runner_support import build, end_node, start_node, wire
from sosho_flow import (
    AgentNode,
    AgentSettings,
    ChoiceType,
    FlowStore,
    NamedType,
    NodeRunRecord,
    NumberType,
    ObjectType,
    Port,
    TextType,
    host_runtime,
    install_store,
)
from sosho_flow.agent_executor import run_folder
from sosho_flow.agent_gate import RoleGate, role_limits
from sosho_flow.config import REPO_ROOT
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.host_runtime import clear as clear_host
from sosho_flow.host_runtime import install as install_host
from sosho_flow.host_settings import HostSettings
from sosho_flow.node_run import execute_node

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_FLOW_URL", "http://127.0.0.1:3100")
TEXT = TextType()
RUN_SECONDS = 420
pytestmark = pytest.mark.integration


@pytest.fixture
def host(tmp_path: Path) -> Iterator[FlowStore]:
    require_service("litellm", "http://127.0.0.1:4000/health/liveliness")
    key = os.environ.get("LITELLM_MASTER_KEY", "") or container_env("litellm", "LITELLM_MASTER_KEY")
    if not key:
        pytest.skip("The LiteLLM key is not set. Run make setup, then make up.")
    store = FlowStore(f"sqlite:///{tmp_path / 'flow.sqlite'}")
    store.create_tables()
    install_store(store)
    settings = HostSettings(
        runs_dir=tmp_path / "runs",
        skills_dir=tmp_path / "skills",
        text_interval_seconds=0.0,
    ).model_copy(update={"litellm_api_key": SecretStr(key)})
    install_host(HostRuntime(settings, RoleGate(role_limits(REPO_ROOT / "models.yaml"))))
    write_skill(tmp_path / "skills", "demo")
    yield store
    clear_host()
    store.close()


def _run(node: AgentNode, values: dict[str, JsonValue]) -> NodeRunRecord:
    return asyncio.run(execute_node("live-run", node, values, 1))


def _with_ports(node: AgentNode, inputs: list[Port], outputs: list[Port]) -> AgentNode:
    node.inputs, node.outputs = inputs, outputs
    return node


def test_decision_agent_answers_a_choice_field_through_litellm(host: FlowStore) -> None:
    del host
    field = NamedType(name="verdict", type=ChoiceType(options=["yes", "no"]))
    node = agent("decision", [field], user_prompt="Is water wet? Answer with yes or no.")
    node = _with_ports(node, [], [Port(name="verdict", type=field.type)])
    record = _run(node, {})
    assert record.status == "done", record.error
    assert record.outputs["verdict"] in {"yes", "no"}
    assert record.usage is not None
    assert record.usage.total_tokens > 0


def test_local_agent_returns_an_object_and_a_number_and_streams_text(host: FlowStore) -> None:
    why = ObjectType(fields=[NamedType(name="reason", type=TEXT)])
    fields = [NamedType(name="detail", type=why), NamedType(name="score", type=NumberType())]
    node = agent(
        "local-uncensored",
        fields,
        user_prompt="Rate the idea of drinking tea from 1 to 10. Give a short reason.",
    )
    ports = [Port(name=f.name, type=f.type) for f in fields]
    record = _run(_with_ports(node, [], ports), {})
    assert record.status == "done", record.error
    detail = record.outputs["detail"]
    assert isinstance(detail, dict)
    assert isinstance(detail["reason"], str)
    assert isinstance(record.outputs["score"], int | float)
    assert record.usage is not None
    assert record.usage.output_tokens > 0
    kinds = {e.kind for e in host.events_after("live-run", 0)}
    assert "agent_text" in kinds


def test_local_agent_reads_a_file_with_a_tool_then_returns_forced_object_fields(
    host: FlowStore,
) -> None:
    del host
    folder = run_folder(host_runtime.current().settings.runs_dir, "live-run")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "note.txt").write_text("The code word is pelican. The count is 7.\n")
    fields = [
        NamedType(name="word", type=TEXT),
        NamedType(
            name="info", type=ObjectType(fields=[NamedType(name="count", type=NumberType())])
        ),
    ]
    node = agent(
        "local-uncensored",
        fields,
        tools=["read"],
        user_prompt="Use the read tool on the file note.txt. Then report its code word and count.",
    )
    ports = [Port(name=f.name, type=f.type) for f in fields]
    record = _run(_with_ports(node, [], ports), {})
    assert record.status == "done", record.error
    assert str(record.outputs["word"]).lower() == "pelican"
    info = record.outputs["info"]
    assert isinstance(info, dict)
    assert info["count"] == 7


def test_local_agent_without_output_fields_returns_the_answer_text(host: FlowStore) -> None:
    del host
    node = AgentNode(
        id="a", settings=AgentSettings(role="local-uncensored", user_prompt="Reply with: pong")
    )
    record = _run(_with_ports(node, [], [Port(name="answer", type=TEXT)]), {})
    assert record.status == "done", record.error
    answer = record.outputs["answer"]
    assert isinstance(answer, str)
    assert "pong" in answer.lower()


@pytest.fixture
def live() -> Iterator[httpx.Client]:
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


def _agent_workflow(workflow_id: str):
    writer = AgentNode(
        id="writer",
        settings=AgentSettings(
            role="local-uncensored",
            tools=["bash"],
            user_prompt=(
                "Use the bash tool to run the command: echo flowmarker-{topic}. "
                "Then reply with only the text that the command printed."
            ),
        ),
    )
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        writer,
        end_node(NamedType(name="answer", type=TEXT)),
    ]
    wires = [wire("start", "topic", "writer", "topic"), wire("writer", "answer", "end", "answer")]
    return build(workflow_id, nodes, wires)


def test_live_api_and_host_worker_run_start_agent_end_with_progress_events(
    live: httpx.Client,
) -> None:
    workflow_id = f"agent_{uuid.uuid4().hex[:12]}"
    assert live.post("/workflows", json={"id": workflow_id, "name": "agent"}).status_code == 201
    body = {"workflow": dump(_agent_workflow(workflow_id)), "base_version": 0}
    saved = live.post(f"/workflows/{workflow_id}/versions", json=body)
    assert saved.status_code == 201
    assert saved.json()["problems"] == []
    started = live.post(f"/workflows/{workflow_id}/runs", json={"inputs": {"topic": "ok"}})
    assert started.status_code == 202, started.text
    run_id = started.json()["run_id"]
    with live.stream("GET", f"/runs/{run_id}/events", timeout=RUN_SECONDS) as response:
        assert response.status_code == 200
        events = parse_events("".join(response.iter_text()))
    detail = live.get(f"/runs/{run_id}").json()
    assert detail["run"]["status"] == "done", detail
    assert "flowmarker-ok" in str(detail["run"]["outputs"]["answer"])
    steps = [e.outputs["line"] for e in events if e.kind == "agent_step"]
    assert any(str(line).startswith("tool: bash") for line in steps), steps
    assert any(e.kind == "agent_text" for e in events)
    writer = next(n for n in detail["node_runs"] if n["node_id"] == "writer")
    assert writer["usage"]["total_tokens"] > 0
    tools = live.get("/catalog/tools").json()
    assert "bash" in {t["name"] for t in tools}
