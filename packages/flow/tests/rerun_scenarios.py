import asyncio
import threading
import time

from api_support import (
    create_and_save,
    error_of,
    list_workflow,
    parse_events,
    read_events,
    wait_attempt_done,
    wait_finished,
)
from fastapi.testclient import TestClient
from pydantic import JsonValue
from sosho_flow import EXECUTORS, EventRecord, Executor, Node, RerunStarted
from sosho_flow.api.runs import RunRef


class Slow:
    def __init__(self, inner: Executor) -> None:
        self.inner = inner
        self.release = threading.Event()
        self.armed = False

    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if self.armed and node.id == "pack":
            await asyncio.to_thread(self.release.wait, 30)
        return await self.inner.run(node, inputs)


def _collect(client: TestClient, run_id: str, last: int, out: list[EventRecord]) -> None:
    headers = {"Last-Event-ID": str(last)}
    with client.stream("GET", f"/runs/{run_id}/events", headers=headers) as response:
        out.extend(parse_events("".join(response.iter_text())))


def rerun_returns_at_once_streams_events_and_refuses_a_second(client: TestClient) -> None:
    assert create_and_save(client, list_workflow("slow")).status_code == 201
    started = client.post("/workflows/slow/runs", json={"inputs": {"topic": "tea"}})
    run_id = RunRef.model_validate(started.json()).run_id
    wait_finished(client, run_id)
    first = read_events(client, run_id)
    slow = Slow(EXECUTORS["function"])
    EXECUTORS["function"] = slow
    try:
        slow.armed = True
        again = client.post(f"/runs/{run_id}/nodes/pack/rerun")
        assert again.status_code == 202
        assert RerunStarted.model_validate(again.json()) == RerunStarted(
            node_run_id=f"{run_id}:pack:2", attempt=2
        )
        detail = client.get(f"/runs/{run_id}").json()
        assert [r["attempt"] for r in detail["history"] if r["node_id"] == "pack"] == [1]
        second = client.post(f"/runs/{run_id}/nodes/pack/rerun")
        assert second.status_code == 409
        assert "already has a rerun" in error_of(second.json()).message
        seen: list[EventRecord] = []
        reader = threading.Thread(target=_collect, args=(client, run_id, first[-1].seq, seen))
        reader.start()
        time.sleep(1.0)
        assert reader.is_alive()
        assert [(e.attempt, e.status) for e in seen] == []
        slow.release.set()
        reader.join(timeout=20)
        assert not reader.is_alive()
    finally:
        slow.release.set()
        EXECUTORS["function"] = slow.inner
    assert [(e.node_id, e.attempt, e.status) for e in seen] == [
        ("pack", 2, "running"),
        ("pack", 2, "done"),
    ]
    assert wait_attempt_done(client, run_id, "pack", 2).status == "done"
    detail = client.get(f"/runs/{run_id}").json()
    assert [r["attempt"] for r in detail["node_runs"] if r["node_id"] == "pack"] == [2]
    assert [r["attempt"] for r in detail["history"] if r["node_id"] == "pack"] == [1, 2]
    assert client.post(f"/runs/{run_id}/nodes/pack/rerun").status_code == 202
