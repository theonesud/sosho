from pathlib import Path

import pytest
from api_support import leftover_rows
from live_agent_steps import (
    ROLE,
    UNKNOWN_ROLE,
    root_with_dead_model_url,
    step_fields,
    step_free_text,
    step_prompt_order,
    step_read_tool,
    word_node,
)
from live_host import live_host, run_node
from live_rows import rows_left
from live_support import new_prefix

pytestmark = pytest.mark.live
STEPS = ("role", "dead", "free", "fields", "read", "order")


def test_local_pi_agent_journey(tmp_path: Path) -> None:
    prefix = new_prefix()
    role, dead, free, fields, read, order = (f"{prefix}-{step}" for step in STEPS)

    with live_host(tmp_path / "role") as (store, _):
        record = run_node(role, word_node(UNKNOWN_ROLE), {"word": "pong"})
        assert record.status == "failed"
        assert "pi model error: " in str(record.error)
        assert UNKNOWN_ROLE in str(record.error)
        store.forget_runs([role])

    with live_host(tmp_path / "dead", root_with_dead_model_url(tmp_path / "root")) as (store, _):
        record = run_node(dead, word_node(ROLE), {"word": "pong"})
        assert record.status == "failed"
        assert "pi model error: " in str(record.error)
        store.forget_runs([dead])

    with live_host(tmp_path / "live") as (store, settings):
        step_free_text(free)
        step_fields(store, fields)
        step_read_tool(settings, read)
        step_prompt_order(settings, order)
        store.forget_runs([free, fields, read, order])
        assert (
            leftover_rows(
                store.engine, ("workflow_runs", "workflow_node_runs", "workflow_run_events")
            )
            == {}
        )
    assert rows_left(prefix, []) == {}
