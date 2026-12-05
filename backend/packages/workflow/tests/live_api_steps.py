import time

from api_support import dump, list_workflow
from live_workflow import Live
from runner_support import TEXT, build, end_node, start_node, wire
from sub_scenarios import wrap

from backend.packages.workflow.domain.nodes import (
    AgentNode,
    AgentSettings,
    HumanField,
    HumanNode,
    HumanSettings,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import NamedType

PROMPTS = {"coder", "researcher", "summarizer"}


def step_catalog(live: Live) -> None:
    assert live.client.get("/health").status_code == 200
    bad = {"Authorization": "Bearer wrong"}
    assert live.client.get("/api/workflow/workflows", headers=bad).status_code == 401
    assert {p["name"] for p in live.client.get("/api/workflow/catalog/prompts").json()} == PROMPTS
    assert "main" in {r["name"] for r in live.client.get("/api/workflow/catalog/roles").json()}
    assert live.client.get("/api/workflow/catalog/skills").json()
    assert "bash" in {t["name"] for t in live.client.get("/api/workflow/catalog/tools").json()}


def step_save_run_rerun(live: Live) -> None:
    workflow = list_workflow(live.name("list"))
    live.save(workflow)
    body = {"workflow": dump(workflow), "base_version": 0}
    stale = live.client.post(f"/api/workflow/workflows/{workflow.id}/versions", json=body)
    assert stale.status_code == 409
    assert stale.json()["error"]["current_version"] == 1
    run_id = live.start(workflow.id, {"topic": "tea"})
    events = live.events(run_id)
    detail = live.detail(run_id)
    assert detail.run.status == "done"
    assert detail.run.outputs == {"items": ["tea"]}
    assert [(e.node_id, e.status) for e in events if e.node_id == "pack"] == [
        ("pack", "running"),
        ("pack", "done"),
    ]
    last = events[-1]
    assert (last.kind, last.status, last.outputs) == ("run_status", "done", {"items": ["tea"]})
    again = live.client.post(f"/api/workflow/runs/{run_id}/nodes/pack/rerun")
    assert again.status_code == 202
    assert (again.json()["attempt"], again.json()["status"]) == (2, "running")
    later = live.events(run_id, last.seq)
    assert [(e.attempt, e.status) for e in later] == [(2, "running"), (2, "done")]
    listed = live.client.get(f"/api/workflow/workflows/{workflow.id}/runs").json()
    assert [r["id"] for r in listed] == [run_id]


def step_sub_workflow(live: Live) -> None:
    inner = list_workflow(live.name("inner"))
    live.save(inner)
    outer = wrap(live.name("outer"), inner)
    live.save(outer)
    run_id = live.start(outer.id, {"topic": "tea"})
    events = live.events(run_id)
    detail = live.detail(run_id)
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"items": ["tea"]}
    sub = next(r for r in detail.node_runs if r.node_id == "sub")
    assert sub.sub_run_id is not None
    inner_run = live.detail(sub.sub_run_id)
    assert (inner_run.run.parent_run_id, inner_run.run.status) == (run_id, "done")
    assert sub.sub_run_id in {e.sub_run_id for e in events}
    assert live.client.get(f"/api/workflow/workflows/{inner.id}/runs").json() == []
    params = {"include_sub_runs": True}
    listed = live.client.get(f"/api/workflow/workflows/{inner.id}/runs", params=params).json()
    assert [r["id"] for r in listed] == [sub.sub_run_id]


def _start_human(live: Live, label: str) -> tuple[str, str, list[dict[str, object]]]:
    ask = HumanNode(
        id="ask",
        settings=HumanSettings(
            message="Check {topic}", fields=[HumanField(name="edit", type=TEXT, prefill="topic")]
        ),
    )
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        ask,
        end_node(NamedType(name="edit", type=TEXT)),
    ]
    wires = [wire("start", "topic", "ask", "topic"), wire("ask", "edit", "end", "edit")]
    workflow = build(live.name(label), nodes, wires)
    live.save(workflow)
    run_id = live.start(workflow.id, {"topic": "tea"})
    pending: list[dict[str, object]] = []
    for _ in range(200):
        pending = live.client.get(f"/api/workflow/runs/{run_id}/human/requests").json()
        if pending:
            break
        time.sleep(0.1)
    assert len(pending) == 1
    return workflow.id, run_id, pending


def step_human_reply(live: Live) -> None:
    _, run_id, pending = _start_human(live, "reply")
    assert pending[0]["message"] == "Check tea"
    assert live.detail(run_id).run.status == "running"
    url = f"/api/workflow/human/requests/{pending[0]['id']}/reply"
    assert live.client.post(url, json={"values": {"edit": 5}}).status_code == 422
    assert live.client.post(url, json={"values": {"edit": "tea, hot"}}).status_code == 200
    assert live.client.post(url, json={"values": {"edit": "again"}}).status_code == 409
    detail = live.wait(run_id)
    assert detail.run.status == "done", detail.run.error
    assert detail.run.outputs == {"edit": "tea, hot"}


def step_human_cancel(live: Live) -> None:
    workflow_id, run_id, pending = _start_human(live, "cancel")
    request_url = f"/api/workflow/human/requests/{pending[0]['id']}"
    cancelled = live.client.post(f"/api/workflow/runs/{run_id}/cancel")
    assert cancelled.status_code == 202, cancelled.text
    detail = live.detail(run_id)
    assert detail.run.status == "cancelled"
    assert detail.run.error == "Run cancelled by person"
    by_node = {r.node_id: r for r in detail.node_runs}
    assert by_node["start"].status == "done"
    for name in ("ask", "end"):
        assert by_node[name].status == "not_run"
        assert "cancelled the run" in (by_node[name].error or "")
    assert live.client.get(request_url).json()["status"] == "cancelled"
    assert live.client.get(f"/api/workflow/runs/{run_id}/human/requests").json() == []
    assert live.client.post(f"/api/workflow/runs/{run_id}/cancel").status_code == 409
    assert (
        live.client.post(f"{request_url}/reply", json={"values": {"edit": "x"}}).status_code == 409
    )
    live.delete(workflow_id)
    assert live.client.get(f"/api/workflow/runs/{run_id}").status_code == 404


def step_agent_bash(live: Live) -> None:
    prompt = (
        "Use the bash tool to run the command: echo flowmarker-{topic}. "
        "Then reply with only the text that the command printed."
    )
    settings = AgentSettings(role="local-uncensored", tools=["bash"], user_prompt=prompt)
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        AgentNode(id="writer", settings=settings),
        end_node(NamedType(name="answer", type=TEXT)),
    ]
    wires = [wire("start", "topic", "writer", "topic"), wire("writer", "answer", "end", "answer")]
    workflow = build(live.name("agent"), nodes, wires)
    live.save(workflow)
    run_id = live.start(workflow.id, {"topic": "ok"})
    events = live.events(run_id)
    detail = live.detail(run_id)
    assert detail.run.status == "done", detail
    assert "flowmarker-ok" in str(detail.run.outputs["answer"])
    steps = [e.outputs["line"] for e in events if e.kind == "agent_step"]
    assert any(str(line).startswith("tool: bash") for line in steps), steps
    assert any(e.kind == "agent_text" for e in events)
    writer = next(n for n in detail.node_runs if n.node_id == "writer")
    assert writer.usage is not None
    assert writer.usage.total_tokens > 0
