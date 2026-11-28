import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path

import pytest
from flows import draft, edge, tool, trigger
from sosho_engine.errors import ConflictError, NotFoundError
from sosho_engine.spec.models import Workflow, WorkflowDraft, draft_to_workflow
from sosho_engine.store.repository import SCHEMA_VERSION, Store
from sosho_engine.store.tables import TriggerRow, WorkflowSummary
from sqlalchemy import create_engine, inspect
from sqlalchemy.exc import IntegrityError


def _spec(workflow_id: str, version: int, name: str = "flow") -> Workflow:
    body = draft([trigger(), tool("a", "echo", value=1)], [edge("start", "a")], name=name)
    return draft_to_workflow(WorkflowDraft.model_validate(body), workflow_id, version)


def _store(tmp_path: Path) -> tuple[Store, Path]:
    path = tmp_path / "store.sqlite"
    store = Store(f"sqlite:///{path}")
    store.create_tables()
    return store, path


def _row(workflow_id: str, mode: str, ref: str | None) -> TriggerRow:
    return TriggerRow(workflow_id=workflow_id, node_id="n", version=1, mode=mode, ref=ref)


def _refuse_listing(self: Store) -> list[WorkflowSummary]:
    pytest.fail("get_workflow must not list every workflow")


def test_trigger_lookups_use_an_index_and_sql_filters(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store, path = _store(tmp_path)
    for workflow_id in ("a", "b"):
        store.create_workflow(workflow_id, workflow_id, None, _spec(workflow_id, 1))
    store.save_binding("a", [_row("a", "workflow_finished", "b")], {})
    store.save_binding("b", [_row("b", "webhook", None)], {})
    with closing(sqlite3.connect(path)) as conn:
        indexed = {
            tuple(column[2] for column in conn.execute(f"PRAGMA index_info({index[1]})"))
            for index in conn.execute("PRAGMA index_list(engine_triggers)")
        }
    assert ("mode", "ref") in indexed
    assert [row.workflow_id for row in store.finished_triggers("b")] == ["a"]
    assert not hasattr(store, "replace_triggers")
    monkeypatch.setattr(Store, "list_workflows", _refuse_listing)
    assert store.get_workflow("a").id == "a"
    with pytest.raises(NotFoundError):
        store.get_workflow("missing")
    store.close()


def test_add_version_refuses_a_stale_base_and_reports_the_current_version(
    tmp_path: Path,
) -> None:
    store, _ = _store(tmp_path)
    store.create_workflow("w", "w", None, _spec("w", 1))
    store.add_version("w", 1, _spec("w", 2))
    with pytest.raises(ConflictError, match="version 2"):
        store.add_version("w", 1, _spec("w", 2))
    with pytest.raises(ConflictError):
        store.add_version("w", 2, _spec("w", 9))
    assert [v.version for v in store.list_versions("w")] == [1, 2]
    store.close()


def test_create_workflow_with_a_first_version_is_one_transaction(tmp_path: Path) -> None:
    store, _ = _store(tmp_path)
    store.create_workflow("w", "w", None, _spec("w", 1))
    assert store.get_workflow("w").latest_version == 1
    with pytest.raises(ConflictError):
        store.create_workflow("w", "w", None, _spec("w", 1))
    with pytest.raises(IntegrityError):
        store.create_workflow("x", "x", None, _spec("other", 1))
    with pytest.raises(NotFoundError):
        store.get_workflow("x")
    store.close()


def test_a_database_of_another_schema_version_is_refused(tmp_path: Path) -> None:
    store, path = _store(tmp_path)
    store.close()
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute("UPDATE engine_meta SET value = ? WHERE name = 'schema_version'", ("0",))
    other = Store(f"sqlite:///{path}")
    with pytest.raises(RuntimeError, match=f"schema version 0.*expects {SCHEMA_VERSION}"):
        other.create_tables()
    other.close()
    legacy = tmp_path / "legacy.sqlite"
    with closing(sqlite3.connect(legacy)) as conn, conn:
        conn.execute("CREATE TABLE engine_workflows (id TEXT)")
    old = Store(f"sqlite:///{legacy}")
    with pytest.raises(RuntimeError, match="schema version"):
        old.create_tables()
    old.close()


def test_a_current_database_starts_again_and_keeps_unrelated_tables(tmp_path: Path) -> None:
    store, path = _store(tmp_path)
    store.create_tables()
    store.close()
    names = inspect(create_engine(f"sqlite:///{path}")).get_table_names()
    assert {"engine_meta", "engine_workflows"} <= set(names)


def test_foreign_keys_cascade_and_are_enforced(tmp_path: Path) -> None:
    store, path = _store(tmp_path)
    store.create_workflow("w", "w", None, _spec("w", 1))
    store.save_binding("w", [_row("w", "webhook", None)], {"n": "tok"})
    store.register_run("r1", "w")
    with pytest.raises(IntegrityError):
        store.save_binding("ghost", [_row("ghost", "webhook", None)], {})
    with pytest.raises(IntegrityError):
        store.register_run("r2", "ghost")
    engine = create_engine(f"sqlite:///{path}")
    for table in ("engine_workflow_versions", "engine_triggers", "engine_webhook_tokens"):
        keys = inspect(engine).get_foreign_keys(table)
        assert [key.get("options", {}).get("ondelete") for key in keys] == ["CASCADE"], table
    assert [
        k.get("options", {}).get("ondelete")
        for k in inspect(engine).get_foreign_keys("engine_runs")
    ] == ["CASCADE"]
    store.delete_workflow("w")
    assert store.list_triggers("w") == []
    assert store.get_tokens("w") == {}
    assert store.run_ids("w", 10, 0) == []
    store.close()
    engine.dispose()


def test_list_versions_reads_the_name_column_and_all_timestamps_share_a_type(
    tmp_path: Path,
) -> None:
    store, path = _store(tmp_path)
    store.create_workflow("w", "w", None, _spec("w", 1, name="first"))
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute("UPDATE engine_workflow_versions SET spec = 'not json'")
    listed = store.list_versions("w")
    assert [(v.version, v.name) for v in listed] == [(1, "first")]
    assert datetime.fromisoformat(listed[0].created_at).tzinfo is not None
    engine = create_engine(f"sqlite:///{path}")
    kinds = {
        table: str(
            next(c for c in inspect(engine).get_columns(table) if c["name"] == "created_at")["type"]
        )
        for table in ("engine_workflows", "engine_workflow_versions", "engine_runs")
    }
    assert len(set(kinds.values())) == 1, kinds
    store.close()
    engine.dispose()
