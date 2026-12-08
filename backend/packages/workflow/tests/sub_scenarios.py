import time

from api_support import (
    Json,
    create_and_save,
    dump,
    list_workflow,
    read_events,
    save,
    store_unchecked,
    wait_attempt_done,
    wait_finished,
)
from fastapi.testclient import TestClient
from human_scenarios import wait_pending
from human_stop_scenarios import gated_ask
from pydantic import TypeAdapter
from runner_support import build, convert, end_node, start_node, wire

from backend.database.workflow.records import NodeRunRecord, RunRecord
from backend.packages.workflow.domain.nodes import (
    EndNode,
    StartNode,
    Workflow,
    WorkflowNode,
    WorkflowSettings,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.signatures import WorkflowSignature
from backend.packages.workflow.domain.types import TextType
from backend.packages.workflow.engine.reruns import RerunStarted
from backend.packages.workflow.library.resolver import InMemoryResolver, LibraryResolver
from backend.packages.workflow.services.checking import Checked
from backend.routes.workflow.runs import RunRef
from backend.routes.workflow.workflows import SaveResponse

TEXT = TextType()
RUNS = TypeAdapter(list[RunRecord])


def built_signature(child: Workflow) -> WorkflowSignature:
    start = next(n for n in child.nodes if isinstance(n, StartNode))
    end = next(n for n in child.nodes if isinstance(n, EndNode))
    return WorkflowSignature(list(start.settings.inputs), list(end.outputs))


def known_resolver(child: Workflow, version: int | None) -> LibraryResolver:
    known = InMemoryResolver()
    known.workflows[(child.id, version)] = built_signature(child)
    return LibraryResolver(known)


def workflow_node(node_id: str, child: Workflow, version: int | None = 1) -> WorkflowNode:
    settings = WorkflowSettings(workflow_id=child.id, version=version)
    return WorkflowNode(id=node_id, settings=settings)


def wrap(workflow_id: str, child: Workflow, version: int | None = 1) -> Workflow:
    signature = built_signature(child)
    nodes = [start_node(*signature.inputs), workflow_node("sub", child, version), end_node()]
    wires = [wire("start", p.name, "sub", p.name) for p in signature.inputs]
    wires += [wire("sub", p.name, "end", p.name) for p in signature.outputs]
    return build(workflow_id, nodes, wires, known_resolver(child, version))


def build_two(workflow_id: str, child: Workflow) -> Workflow:
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        workflow_node("a", child),
        workflow_node("b", child),
        end_node(),
    ]
    wires = [
        wire("start", "topic", "a", "topic"),
        wire("start", "topic", "b", "topic"),
        wire("a", "topic", "end", "topic"),
    ]
    return build(workflow_id, nodes, wires, known_resolver(child, 1))


def start_run(client: TestClient, workflow_id: str, inputs: Json) -> str:
    started = client.post(f"/api/workflow/workflows/{workflow_id}/runs", json={"inputs": inputs})
    assert started.status_code == 202, started.text
    return RunRef.model_validate(started.json()).run_id


def node_runs(client: TestClient, run_id: str) -> dict[str, NodeRunRecord]:
    body = client.get(f"/api/workflow/runs/{run_id}").json()
    return {r["node_id"]: NodeRunRecord.model_validate(r) for r in body["node_runs"]}


def nested_runs_wire_outputs_stream_events_list_and_rerun(client: TestClient) -> None:
    assert create_and_save(client, list_workflow("inner")).status_code == 201
    assert create_and_save(client, wrap("middle", list_workflow("inner"))).status_code == 201
    assert (
        create_and_save(client, wrap("top", wrap("middle", list_workflow("inner")))).status_code
        == 201
    )
    run_id = start_run(client, "top", {"topic": "tea"})
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.outputs) == ("done", {"list": ["tea"]})
    assert detail.run.parent_run_id is None
    sub = node_runs(client, run_id)["sub"]
    assert (sub.status, sub.outputs, sub.inputs) == ("done", {"list": ["tea"]}, {"topic": "tea"})
    assert sub.sub_run_id is not None
    mid = wait_finished(client, sub.sub_run_id)
    assert (mid.run.parent_run_id, mid.run.parent_node_id) == (run_id, "sub")
    assert (mid.run.workflow_id, mid.run.status) == ("middle", "done")
    leaf_id = node_runs(client, sub.sub_run_id)["sub"].sub_run_id
    assert leaf_id is not None
    leaf = wait_finished(client, leaf_id)
    assert (leaf.run.parent_run_id, leaf.run.workflow_id) == (sub.sub_run_id, "inner")

    assert RUNS.validate_python(client.get("/api/workflow/workflows/middle/runs").json()) == []
    listed = RUNS.validate_python(
        client.get("/api/workflow/workflows/middle/runs", params={"include_sub_runs": True}).json()
    )
    assert [r.id for r in listed] == [sub.sub_run_id]
    assert [
        r.id for r in RUNS.validate_python(client.get("/api/workflow/workflows/top/runs").json())
    ] == [run_id]

    events = read_events(client, run_id)
    seen = {(e.run_id, e.node_id) for e in events if e.status == "done" and e.node_id}
    assert {(leaf_id, "pack"), (leaf_id, "end"), (sub.sub_run_id, "sub"), (run_id, "sub")} <= seen
    running = [e for e in events if e.node_id == "sub" and e.status == "running"]
    assert {(e.run_id, e.sub_run_id) for e in running} == {
        (run_id, sub.sub_run_id),
        (sub.sub_run_id, leaf_id),
    }
    assert {e.run_id for e in events} == {run_id, sub.sub_run_id, leaf_id}
    assert [e.seq for e in events] == sorted(e.seq for e in events)
    cut = next(e.seq for e in events if e.run_id == leaf_id and e.node_id == "pack")
    later = read_events(client, run_id, cut)
    assert later == [e for e in events if e.seq > cut]

    again = client.post(f"/api/workflow/runs/{run_id}/nodes/sub/rerun")
    assert again.status_code == 202, again.text
    assert RerunStarted.model_validate(again.json()).attempt == 2
    second = wait_attempt_done(client, run_id, "sub", 2)
    assert (second.attempt, second.status, second.outputs) == (2, "done", {"list": ["tea"]})
    assert second.sub_run_id not in (None, sub.sub_run_id)
    assert wait_finished(client, str(second.sub_run_id)).run.parent_node_id == "sub"
    assert second.sub_run_id is not None
    inner_id = node_runs(client, str(second.sub_run_id))["sub"].sub_run_id
    assert inner_id is not None
    wait_finished(client, inner_id)
    last = read_events(client, run_id)[-1].seq
    inner = client.post(f"/api/workflow/runs/{inner_id}/nodes/pack/rerun")
    assert inner.status_code == 202, inner.text
    assert RerunStarted.model_validate(inner.json()).attempt == 2
    streamed = read_events(client, run_id, last)
    assert [(e.run_id, e.node_id, e.attempt, e.status) for e in streamed] == [
        (inner_id, "pack", 2, "running"),
        (inner_id, "pack", 2, "done"),
    ]
    assert wait_attempt_done(client, inner_id, "pack", 2).status == "done"
    assert node_runs(client, run_id)["sub"].attempt == 2


def failures_name_the_inner_node_and_a_bad_sub_workflow_never_starts(client: TestClient) -> None:
    nodes = [
        start_node(Port(name="word", type=TEXT)),
        convert("bad", "text", "number"),
        end_node(),
    ]
    wires = [wire("start", "word", "bad", "value"), wire("bad", "result", "end", "result")]
    inner = build("fails", nodes, wires)
    assert create_and_save(client, inner).status_code == 201
    assert create_and_save(client, wrap("outer", inner)).status_code == 201
    run_id = start_run(client, "outer", {"word": "abc"})
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.failed_node) == ("failed", "sub")
    error = detail.run.error or ""
    assert "workflow fails failed in node bad" in error
    assert "Node bad:" in error
    sub = node_runs(client, run_id)["sub"]
    assert (sub.status, sub.error) == ("failed", error)
    assert sub.sub_run_id is not None
    assert node_runs(client, run_id)["end"].status == "not_run"
    assert wait_finished(client, sub.sub_run_id).run.status == "failed"

    broken = list_workflow("broken")
    pack = next(n for n in broken.nodes if n.id == "pack")
    pack.fixed = {"nope": 1}
    assert (
        client.post("/api/workflow/workflows", json={"id": "broken", "name": "broken"}).status_code
        == 201
    )
    store_unchecked(client, broken, 1)
    held_wrap = wrap("holder", list_workflow("broken"), 2)
    assert create_and_save(client, held_wrap).status_code == 201
    held = wait_finished(client, start_run(client, "holder", {"topic": "tea"}))
    assert held.run.status == "failed"
    assert "bad_fixed_value" in (held.run.error or "")
    assert node_runs(client, held.run.id)["sub"].sub_run_id is not None
    sub_id = str(node_runs(client, held.run.id)["sub"].sub_run_id)
    assert client.get(f"/api/workflow/runs/{sub_id}").status_code == 404


def reject_inside_stops_the_parent_and_cancels_other_sub_runs(client: TestClient) -> None:
    ask = gated_ask("ask_one")
    assert create_and_save(client, ask).status_code == 201
    single = wrap("one", ask)
    assert create_and_save(client, single).status_code == 201
    run_id = start_run(client, "one", {"topic": "tea"})
    (request,) = wait_pending(client, run_id)
    assert request.run_id != run_id
    assert request.node_id == "gate"
    assert (request.workflow_id, request.dbos_id) == ("ask_one", request.id)
    assert [r["id"] for r in client.get("/api/workflow/human/requests").json()] == [request.id]
    assert client.post(f"/api/workflow/human/requests/{request.id}/reject").status_code == 200
    detail = wait_finished(client, run_id)
    assert (detail.run.status, detail.run.error) == ("stopped", "stopped by person")
    found = {r.node_id: r for r in detail.node_runs}
    assert found["sub"].status == "stopped"
    assert found["end"].status == "not_run"
    inner = wait_finished(client, request.run_id)
    assert inner.run.status == "stopped"
    last = [(e.run_id, e.status) for e in read_events(client, run_id) if e.node_id is None][-1]
    assert last == (run_id, "stopped")
    assert client.get("/api/workflow/human/requests").json() == []

    two = build_two("two", ask)
    assert create_and_save(client, two).status_code == 201
    second = start_run(client, "two", {"topic": "tea"})
    asks = wait_pending(client, second, 2)
    assert len({r.run_id for r in asks}) == 2
    first = asks[0]
    assert client.post(f"/api/workflow/human/requests/{first.id}/reject").status_code == 200
    stopped = wait_finished(client, second)
    assert (stopped.run.status, stopped.run.error) == ("stopped", "stopped by person")
    nodes = {r.node_id: r for r in stopped.node_runs}
    states = sorted((r.status, r.error) for r in (nodes["a"], nodes["b"]))
    assert states[0][0] == "not_run"
    assert states[0][1] == "Run stopped by person"
    assert states[1][0] == "stopped"
    other = next(r for r in asks if r.id != first.id)
    assert client.get(f"/api/workflow/human/requests/{other.id}").json()["status"] == "cancelled"
    assert wait_finished(client, other.run_id).run.status == "stopped"
    deadline = time.monotonic() + 5
    while client.get("/api/workflow/human/requests").json() and time.monotonic() < deadline:
        time.sleep(0.05)
    assert client.get("/api/workflow/human/requests").json() == []


def update_available_is_reported_by_save_and_check(client: TestClient) -> None:
    assert create_and_save(client, list_workflow("source")).status_code == 201
    parent = wrap("user", list_workflow("source"))
    first = SaveResponse.model_validate(create_and_save(client, parent).json())
    assert first.version == 1
    note = first.updates["sub"]
    assert (note.workflow_id, note.version, note.latest_version) == ("source", 1, 1)
    assert not note.update_available
    assert save(client, list_workflow("source"), 1).status_code == 201
    checked = Checked.model_validate(
        client.post("/api/workflow/check", json={"workflow": dump(parent)}).json()
    )
    assert checked.problems == []
    note = checked.updates["sub"]
    assert (note.version, note.latest_version, note.update_available) == (1, 2, True)
    again = SaveResponse.model_validate(save(client, parent, 1).json())
    assert again.updates["sub"].update_available
    assert set(again.updates) == {"sub"}
    plain = Checked.model_validate(
        client.post("/api/workflow/check", json={"workflow": dump(list_workflow("x"))}).json()
    )
    assert plain.updates == {}
    follower = wrap("follower", list_workflow("source"), None)
    saved = SaveResponse.model_validate(create_and_save(client, follower).json())
    note = saved.updates["sub"]
    assert (note.version, note.latest_version, note.update_available) == (None, 2, False)
    done = wait_finished(client, start_run(client, "follower", {"topic": "tea"}))
    assert (done.run.status, done.run.outputs) == ("done", {"list": ["tea"]})
    inner = node_runs(client, done.run.id)["sub"].sub_run_id
    assert inner is not None
    assert wait_finished(client, inner).run.version == 2
