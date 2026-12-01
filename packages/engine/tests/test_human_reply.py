import time

from dbos import DBOS
from engine_support import Api, dig, publish, start, wait_pending, wait_terminal
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine.execution.nodes import HUMAN_TOPIC, MAX_REJECTED_CHARS, MAX_REJECTED_REPLIES


def _spec() -> Spec:
    human: Spec = {"id": "ask", "kind": "human", "prompt": "ok?", "actions": ["approve", "reject"]}
    nodes: list[JsonValue] = [trigger(), human, tool("go", "echo", value=1)]
    return draft(nodes, [edge("start", "ask"), edge("ask", "go", "approve")])


def _reply(api: Api, run_id: str, action: str) -> int:
    body: Spec = {"node_id": "ask", "reply": {"action": action}}
    return api.post(f"/runs/{run_id}/input", body).status


def test_second_reply_to_the_same_request_is_refused(api: Api) -> None:
    wid = unique("twice")
    publish(api, _spec(), wid)
    run_id = start(api, wid)
    wait_pending(api, run_id)
    assert _reply(api, run_id, "approve") == 202
    assert _reply(api, run_id, "reject") == 409
    assert wait_terminal(api, run_id) == "succeeded"
    assert _reply(api, run_id, "approve") == 409


def test_invalid_action_does_not_end_the_wait(api: Api) -> None:
    wid = unique("badnode")
    publish(api, _spec(), wid)
    run_id = start(api, wid)
    pending = wait_pending(api, run_id)
    child = str(dig(pending, 0, "run_id"))
    DBOS.send(child, {"action": "input", "value": None}, HUMAN_TOPIC)
    deadline = time.monotonic() + 10
    detail: JsonValue = {}
    rejected: JsonValue = []
    while time.monotonic() < deadline and not rejected:
        detail = api.get(f"/runs/{run_id}").body
        rejected = dig(detail, "pending_human", 0, "rejected_replies")
        time.sleep(0.1)
    assert dig(detail, "summary", "status") == "waiting"
    still = dig(detail, "pending_human")
    assert isinstance(still, list)
    assert len(still) == 1
    assert isinstance(rejected, list)
    assert dig(rejected, 0, "reply") == {"action": "input", "value": None}
    assert "action input is not offered" in str(dig(rejected, 0, "reason"))
    assert _reply(api, run_id, "approve") == 202
    assert wait_terminal(api, run_id) == "succeeded"


def test_invalid_action_through_the_api_is_refused_and_recorded(api: Api) -> None:
    wid = unique("badapi")
    publish(api, _spec(), wid)
    run_id = start(api, wid)
    wait_pending(api, run_id)
    assert _reply(api, run_id, "input") == 409
    deadline = time.monotonic() + 10
    rejected: JsonValue = []
    while time.monotonic() < deadline and not rejected:
        detail = api.get(f"/runs/{run_id}").body
        rejected = dig(detail, "pending_human", 0, "rejected_replies")
        time.sleep(0.2)
    assert isinstance(rejected, list)
    assert dig(rejected, 0, "reply") == {"action": "input", "value": None}
    assert _reply(api, run_id, "approve") == 202
    assert wait_terminal(api, run_id) == "succeeded"


def test_rejected_replies_are_capped_in_count_and_size(api: Api) -> None:
    wid = unique("cap")
    publish(api, _spec(), wid)
    run_id = start(api, wid)
    child = str(dig(wait_pending(api, run_id), 0, "run_id"))
    for number in range(MAX_REJECTED_REPLIES + 1):
        DBOS.send(child, {"action": "input", "value": number}, HUMAN_TOPIC)
    DBOS.send(child, {"action": "input", "value": "x" * (MAX_REJECTED_CHARS * 2)}, HUMAN_TOPIC)
    rejected: JsonValue = []
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        rejected = dig(api.get(f"/runs/{run_id}").body, "pending_human", 0, "rejected_replies")
        last = dig(rejected, -1, "reply") if isinstance(rejected, list) and rejected else None
        if isinstance(last, dict) and "truncated" in last:
            break
        time.sleep(0.2)
    assert isinstance(rejected, list)
    assert len(rejected) == MAX_REJECTED_REPLIES
    assert dig(rejected, 0, "reply", "value") == 2
    truncated = dig(rejected, -1, "reply", "truncated")
    assert isinstance(truncated, str)
    assert len(truncated) == MAX_REJECTED_CHARS
    assert _reply(api, run_id, "approve") == 202
    assert wait_terminal(api, run_id) == "succeeded"
