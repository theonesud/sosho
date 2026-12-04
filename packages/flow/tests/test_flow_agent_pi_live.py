import asyncio
import json
import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from agent_fixtures import agent
from fault_proxy import FaultProxy, fault_proxy, proxy_root
from pydantic import JsonValue, SecretStr
from sosho_flow import AgentNode, FlowStore, NodeRunRecord, Port, TextType, install_store
from sosho_flow.agent_gate import RoleGate, role_limits
from sosho_flow.config import REPO_ROOT
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.host_runtime import clear as clear_host
from sosho_flow.host_runtime import install as install_host
from sosho_flow.host_settings import HostSettings
from sosho_flow.node_run import execute_node
from sosho_flow.run_folder import log_folder

from tests.conftest import container_env, require_service

ROLE = "local-uncensored"
MISSING_ROLE = "no-such-role"
RUN_ID = "pi-run"
pytestmark = pytest.mark.integration


def _key() -> str:
    key = os.environ.get("LITELLM_MASTER_KEY", "") or container_env("litellm", "LITELLM_MASTER_KEY")
    if not key:
        pytest.skip("The LiteLLM key is not set. Run make setup, then make up.")
    return key


def _install(tmp_path: Path, repo_root: Path) -> HostSettings:
    settings = HostSettings(
        runs_dir=tmp_path / "runs",
        skills_dir=tmp_path / "skills",
        text_interval_seconds=0.0,
        repo_root=repo_root,
        pi_command=str(REPO_ROOT / "bin" / "pi-launcher.sh"),
    ).model_copy(update={"litellm_api_key": SecretStr(_key())})
    install_host(HostRuntime(settings, RoleGate(role_limits(REPO_ROOT / "models.yaml"))))
    return settings


@pytest.fixture
def store(tmp_path: Path) -> Iterator[FlowStore]:
    require_service("litellm", "http://127.0.0.1:4000/health/liveliness")
    flow_store = FlowStore(f"sqlite:///{tmp_path / 'flow.sqlite'}")
    flow_store.create_tables()
    install_store(flow_store)
    yield flow_store
    clear_host()
    flow_store.close()


@pytest.fixture
def faulty(store: FlowStore, tmp_path: Path) -> Iterator[FaultProxy]:
    del store
    with fault_proxy(fail_first=1) as proxy:
        _install(tmp_path, proxy_root(tmp_path / "root", f"{proxy.url}/v1"))
        yield proxy


def _node(role: str, **more: object) -> AgentNode:
    node = agent(role, [], **more)
    node.inputs = [Port(name="word", type=TextType())]
    return node


def _run(node: AgentNode) -> NodeRunRecord:
    return asyncio.run(execute_node(RUN_ID, node, {"word": "pong"}, 1))


def test_a_provider_error_fails_the_agent_node_with_the_model_error(faulty: FaultProxy) -> None:
    record = _run(_node(ROLE))
    assert record.status == "failed"
    assert "pi model error: " in str(record.error)
    assert faulty.requests == 1
    assert faulty.failed == 1


def test_an_unknown_role_fails_the_agent_node_and_names_the_role(
    store: FlowStore, tmp_path: Path
) -> None:
    del store
    _install(tmp_path, REPO_ROOT)
    record = _run(_node(MISSING_ROLE))
    assert record.status == "failed"
    assert "pi model error: " in str(record.error)
    assert MISSING_ROLE in str(record.error)


def _events(settings: HostSettings) -> list[dict[str, JsonValue]]:
    path = log_folder(settings.runs_dir, RUN_ID, "a", 1) / "events.jsonl"
    events: list[dict[str, JsonValue]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            item: JsonValue = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict):
            events.append(item)
    return events


def _message(event: dict[str, JsonValue]) -> dict[str, JsonValue]:
    message = event.get("message")
    return message if isinstance(message, dict) else {}


def test_pi_gets_the_system_prompt_and_the_user_prompt_in_order(
    store: FlowStore, tmp_path: Path
) -> None:
    del store
    settings = _install(tmp_path, REPO_ROOT)
    node = _node(
        ROLE,
        system_prompt="Be brief MARKER7 {word}",
        user_prompt="Reply with the single word {word}",
    )
    record = asyncio.run(execute_node(RUN_ID, node, {"word": "work"}, 1))
    assert record.status == "done", record.error
    events = _events(settings)
    kinds = [(e.get("type"), _message(e).get("role")) for e in events]
    system_at = kinds.index(("message_start", "system"))
    user_at = kinds.index(("message_end", "user"))
    assert system_at < user_at
    system = _message(events[system_at])
    assert "MARKER7 work" in json.dumps(system)
    content = _message(events[user_at]).get("content")
    assert isinstance(content, list)
    first = content[0]
    assert isinstance(first, dict)
    assert first.get("text") == "Reply with the single word work"
    assert "MARKER7" not in str(first.get("text"))
