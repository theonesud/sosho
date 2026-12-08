import json
import socket
from pathlib import Path

from agent_fixtures import agent
from live_host import run_node
from pydantic import JsonValue

from backend.common.paths import REPO_ROOT
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.nodes import AgentNode, AgentSettings
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import NamedType, NumberType, ObjectType, TextType
from backend.packages.workflow.engine.paths import log_folder, run_folder
from backend.packages.workflow.host.settings import HostSettings

ROLE = "local-uncensored"
UNKNOWN_ROLE = "no-such-role"


def with_ports(node: AgentNode, inputs: list[Port], fields: list[NamedType]) -> AgentNode:
    node.inputs = inputs
    node.outputs = [Port(name=f.name, type=f.type) for f in fields]
    return node


def word_node(role: str, **more: object) -> AgentNode:
    node = agent(role, [], **more)
    node.inputs = [Port(name="word", type=TextType())]
    return node


def unused_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def root_with_dead_model_url(folder: Path) -> Path:
    real = REPO_ROOT / ".pi"
    models = json.loads((real / "models.json").read_text(encoding="utf-8"))
    models["providers"]["litellm"]["baseUrl"] = f"http://127.0.0.1:{unused_port()}/v1"
    target = folder / ".pi"
    target.mkdir(parents=True)
    (target / "models.json").write_text(json.dumps(models), encoding="utf-8")
    (target / "extensions").symlink_to(real / "extensions")
    (folder / "bin").symlink_to(REPO_ROOT / "bin")
    return folder


def pi_events(settings: HostSettings, run_id: str) -> list[dict[str, JsonValue]]:
    path = log_folder(settings.runs_dir, run_id, "a", 1) / "events.jsonl"
    events: list[dict[str, JsonValue]] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            item: JsonValue = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(item, dict):
            events.append(item)
    return events


def message_of(event: dict[str, JsonValue]) -> dict[str, JsonValue]:
    message = event.get("message")
    return message if isinstance(message, dict) else {}


def step_free_text(run_id: str) -> None:
    prompt = "Reply with: pong"
    node = AgentNode(id="a", title="Pong", settings=AgentSettings(role=ROLE, user_prompt=prompt))
    node = with_ports(node, [], [NamedType(name="pong", type=TextType())])
    record = run_node(run_id, node, {})
    assert record.status == "done", record.error
    assert "pong" in str(record.outputs["pong"]).lower()


def step_fields(store: WorkflowStore, run_id: str) -> None:
    why = ObjectType(fields=[NamedType(name="reason", type=TextType())])
    fields = [NamedType(name="detail", type=why), NamedType(name="score", type=NumberType())]
    prompt = "Rate the idea of drinking tea from 1 to 10. Give a short reason."
    record = run_node(run_id, with_ports(agent(ROLE, fields, user_prompt=prompt), [], fields), {})
    assert record.status == "done", record.error
    detail = record.outputs["detail"]
    assert isinstance(detail, dict)
    assert isinstance(detail["reason"], str)
    assert isinstance(record.outputs["score"], int | float)
    assert record.usage is not None
    assert record.usage.output_tokens > 0
    assert "agent_text" in {e.kind for e in store.events_after(run_id, 0)}


def step_read_tool(settings: HostSettings, run_id: str) -> None:
    folder = run_folder(settings.runs_dir, run_id)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "note.txt").write_text("The code word is pelican. The count is 7.\n")
    info = ObjectType(fields=[NamedType(name="count", type=NumberType())])
    found = [NamedType(name="word", type=TextType()), NamedType(name="info", type=info)]
    ask = "Use the read tool on the file note.txt. Then report its code word and count."
    node = with_ports(agent(ROLE, found, tools=["read"], user_prompt=ask), [], found)
    record = run_node(run_id, node, {})
    assert record.status == "done", record.error
    assert str(record.outputs["word"]).lower() == "pelican"
    assert record.outputs["info"] == {"count": 7}


def step_prompt_order(settings: HostSettings, run_id: str) -> None:
    node = word_node(
        ROLE,
        system_prompt="Be brief MARKER7 {word}",
        user_prompt="Reply with the single word {word}",
    )
    record = run_node(run_id, node, {"word": "work"})
    assert record.status == "done", record.error
    events = pi_events(settings, run_id)
    kinds = [(e.get("type"), message_of(e).get("role")) for e in events]
    system_at = kinds.index(("message_start", "system"))
    user_at = kinds.index(("message_end", "user"))
    assert system_at < user_at
    assert "MARKER7 work" in json.dumps(message_of(events[system_at]))
    content = message_of(events[user_at]).get("content")
    assert isinstance(content, list)
    first = content[0]
    assert isinstance(first, dict)
    assert first.get("text") == "Reply with the single word work"
