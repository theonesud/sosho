import uuid

import pytest
from dbos import DBOS
from engine_support import Api, dig, publish, run_to_end, start, wait_pending, wait_terminal
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine import runtime
from sosho_engine.execution import runflow


def _human_spec() -> Spec:
    human: Spec = {
        "id": "ask",
        "kind": "human",
        "prompt": "Ship?",
        "actions": ["approve", "reject"],
        "wait_seconds": 60.0,
        "default_action": "reject",
    }
    nodes: list[JsonValue] = [trigger(), human]
    return draft(nodes, [edge("start", "ask")])


def test_reply_to_a_cancelled_run_is_refused_and_not_listed_as_pending(api: Api) -> None:
    wid = unique("e15")
    publish(api, _human_spec(), wid)
    run_id = start(api, wid)
    wait_pending(api, run_id)
    assert api.post(f"/runs/{run_id}/cancel").status == 202
    assert wait_terminal(api, run_id) == "cancelled"
    assert dig(api.get(f"/runs/{run_id}").body, "pending_human") == []
    body: Spec = {"node_id": "ask", "reply": {"action": "approve", "value": None}}
    assert api.post(f"/runs/{run_id}/input", body).status == 409


def test_follow_ups_start_after_the_event_stream_closes(
    api: Api, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []
    close = runflow.Telemetry.close

    async def spy_close(self: runflow.Telemetry) -> None:
        calls.append("close")
        await close(self)

    async def spy_follow(*_args: object) -> None:
        calls.append("follow_ups")
        raise RuntimeError("follow-up start failed")

    monkeypatch.setattr(runflow.Telemetry, "close", spy_close)
    monkeypatch.setattr(runflow, "_start_follow_ups", spy_follow)
    wid = unique("e14")
    publish(api, draft([trigger(), tool("a", "echo")], [edge("start", "a")]), wid)
    run_to_end(api, wid)
    assert calls == ["close", "follow_ups"]


def test_failed_start_leaves_no_phantom_row_and_the_workflow_can_be_deleted(
    api: Api, monkeypatch: pytest.MonkeyPatch
) -> None:
    wid = unique("e16a")
    publish(api, draft([trigger(), tool("a", "echo")], [edge("start", "a")]), wid)

    async def refuse(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("start refused")

    with monkeypatch.context() as patch:
        patch.setattr(DBOS, "start_workflow_async", refuse)
        with pytest.raises(RuntimeError, match="start refused"):
            api.post(f"/workflows/{wid}/runs", {"input": {}})
    assert runtime.current().store.run_ids(wid, 10, 0) == []
    assert api.delete(f"/workflows/{wid}").status == 204


def test_workflow_delete_treats_an_indexed_run_without_a_dbos_row_as_deleted(api: Api) -> None:
    wid = unique("e16b")
    publish(api, draft([trigger(), tool("a", "echo")], [edge("start", "a")]), wid)
    runtime.current().store.register_run(uuid.uuid4().hex, wid)
    assert api.delete(f"/workflows/{wid}").status == 204
    assert api.get(f"/workflows/{wid}").status == 404


def test_run_delete_by_id_removes_a_phantom_index_row_and_keeps_404_for_unknown(api: Api) -> None:
    wid = unique("e16c")
    publish(api, draft([trigger(), tool("a", "echo")], [edge("start", "a")]), wid)
    phantom = uuid.uuid4().hex
    runtime.current().store.register_run(phantom, wid)
    assert api.delete(f"/runs/{phantom}").status == 204
    assert runtime.current().store.run_ids(wid, 10, 0) == []
    assert api.delete(f"/runs/{phantom}").status == 404
    assert api.delete("/runs/no-such-run").status == 404
