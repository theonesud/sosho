import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from dbos import DBOS
from sosho_flow import ticker

NOW = datetime(2026, 12, 4, 12, 0, tzinfo=UTC)


def test_prune_deletes_only_finished_tick_rows_older_than_one_day(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    listed: dict[str, object] = {}
    deleted: list[tuple[list[str], dict[str, object]]] = []

    async def fake_list(**filters: object) -> list[SimpleNamespace]:
        listed.update(filters)
        return [SimpleNamespace(workflow_id="sched-a"), SimpleNamespace(workflow_id="sched-b")]

    async def fake_delete(ids: list[str], **options: object) -> None:
        deleted.append((ids, options))

    monkeypatch.setattr(DBOS, "list_workflows_async", fake_list)
    monkeypatch.setattr(DBOS, "delete_workflows_async", fake_delete)
    assert asyncio.run(ticker.prune_ticks(NOW)) == 2
    assert listed["name"] == ticker.SCHEDULE_NAME
    assert listed["status"] == ticker.FINISHED_STATUSES
    assert "PENDING" not in ticker.FINISHED_STATUSES
    assert "ENQUEUED" not in ticker.FINISHED_STATUSES
    assert listed["end_time"] == (NOW - timedelta(hours=24)).isoformat()
    assert listed["limit"] == ticker.PRUNE_BATCH
    assert deleted == [(["sched-a", "sched-b"], {})]


def test_prune_deletes_nothing_when_no_row_is_old(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_list(**_: object) -> list[SimpleNamespace]:
        return []

    async def fake_delete(*_: object, **__: object) -> None:
        raise AssertionError("delete must not run for an empty list")

    monkeypatch.setattr(DBOS, "list_workflows_async", fake_list)
    monkeypatch.setattr(DBOS, "delete_workflows_async", fake_delete)
    assert asyncio.run(ticker.prune_ticks(NOW)) == 0
