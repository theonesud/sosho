import json
from datetime import UTC, datetime

from api_support import Json, dump
from fastapi.testclient import TestClient
from runner_support import build, end_node, start_node, wire
from steps_names import agent

from backend.database.workflow.records import NodeRunRecord, RunRecord, Usage
from backend.database.workflow.versions import WorkflowRepo
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import TextType
from backend.packages.workflow.engine import context as engine_context

API = "/api/workflow"
NOW = datetime(2026, 1, 1, tzinfo=UTC)


def schema_two_document() -> Json:
    nodes = [
        start_node(Port(name="topic", type=TextType())),
        agent("writer", "Writer", "Write about {subject}."),
        end_node(),
    ]
    wires = [wire("start", "topic", "writer", "subject"), wire("writer", "answer", "end", "final")]
    document = dump(build("old_view", nodes, wires))
    document["schema"] = 2
    return document


def node_run(
    node_id: str, attempt: int, inputs: Json, outputs: Json, usage: Usage | None
) -> object:
    return NodeRunRecord(
        id=f"old_run:{node_id}:{attempt}",
        run_id="old_run",
        node_id=node_id,
        attempt=attempt,
        status="done",
        inputs=inputs,
        outputs=outputs,
        usage=usage,
        started_at=NOW,
        finished_at=NOW,
    )


def an_old_run_draws_from_its_own_stored_names_and_counts_tokens(client: TestClient) -> None:
    store = engine_context.current().store
    WorkflowRepo(store.engine).create("old_view", "Old", "", schema_two_document(), NOW)
    outputs: Json = {"final": "essay"}
    store.begin_run(
        RunRecord(
            id="old_run",
            workflow_id="old_view",
            version=1,
            status="done",
            inputs={"topic": "tea"},
            outputs=outputs,
            started_at=NOW,
            finished_at=NOW,
        )
    )
    small = Usage(input_tokens=10, output_tokens=5, total_tokens=15)
    large = Usage(input_tokens=20, output_tokens=7, total_tokens=27)
    runs = [
        node_run("start", 1, {}, {"topic": "tea"}, None),
        node_run("writer", 1, {"subject": "tea"}, {"answer": "essay"}, small),
        node_run("writer", 2, {"subject": "tea"}, {"answer": "essay"}, large),
        node_run("end", 1, {"final": "essay"}, {"final": "essay"}, None),
    ]
    for record in runs:
        assert isinstance(record, NodeRunRecord)
        store.save_node_run(record)
    shown = client.get(f"{API}/runs/old_run").json()
    assert shown["outputs"] == {"writer": "essay"}
    assert shown["stop_reason"] == {"code": "completed", "error": None}
    assert shown["tokens"]["total"] == {
        "input_tokens": 30,
        "output_tokens": 12,
        "total_tokens": 42,
        "cost": None,
    }
    assert set(shown["tokens"]["nodes"]) == {"writer"}
    assert shown["tokens"]["nodes"]["writer"]["total_tokens"] == 42
    by_node = {r["node_id"]: r for r in shown["node_runs"]}
    assert by_node["writer"]["inputs"] == {"topic": "tea"}
    assert by_node["writer"]["outputs"] == {"writer": "essay"}
    assert by_node["end"]["inputs"] == {"writer": "essay"}
    for found in shown["workflow"]["wires"]:
        assert found["from_port"] in by_node[found["from_node"]]["outputs"]
        assert found["to_port"] in by_node[found["to_node"]]["inputs"]
    assert json.loads(json.dumps(shown["workflow"]))["schema"] == 5
