import threading
import time
import uuid
from datetime import UTC, datetime

from live_rows import connect, database_exists, database_url, drop_database

from backend.common.errors import ConflictError
from backend.database.engine import ensure_database
from backend.database.workflow.store import WorkflowStore
from backend.database.workflow.versions import WorkflowRepo

WORKFLOW_ID = "race_wf"


def _wait_for_lock(dbname: str) -> None:
    query = "SELECT count(*) FROM pg_stat_activity WHERE datname = %s AND wait_event_type = 'Lock'"
    for _ in range(500):
        with connect("postgres") as conn:
            row = conn.execute(query, (dbname,)).fetchone()
        if row is not None and row[0]:
            return
        time.sleep(0.02)
    raise AssertionError("The second save did not wait for the first insert.")


def step_two_saves_on_the_same_base_version_conflict_at_the_unique_key(dbname: str) -> None:
    store = WorkflowStore(database_url(dbname))
    store.create_tables()
    repo = WorkflowRepo(store.engine)
    now = datetime.now(UTC)
    holder = connect(dbname)
    caught: list[BaseException] = []

    def second_save() -> None:
        try:
            repo.add_version(WORKFLOW_ID, 1, {"second": True}, now)
        except ConflictError as error:
            caught.append(error)

    try:
        repo.create(WORKFLOW_ID, "Race", "", now)
        assert repo.add_version(WORKFLOW_ID, 0, {"first": True}, now).version == 1
        holder.execute(
            "INSERT INTO workflow_versions (workflow_id, version, workflow, created_at) "
            "VALUES (%s, 2, '{}', %s)",
            (WORKFLOW_ID, now),
        )
        thread = threading.Thread(target=second_save)
        thread.start()
        _wait_for_lock(dbname)
        holder.commit()
        thread.join(timeout=30)
        assert not thread.is_alive()
        assert len(caught) == 1
        conflict = caught[0]
        assert isinstance(conflict, ConflictError)
        assert conflict.current_version == 2
        assert str(conflict) == f"Workflow {WORKFLOW_ID} is at version 2."
        assert [v.version for v in repo.list_versions(WORKFLOW_ID)] == [1, 2]
    finally:
        holder.close()
        repo.delete(WORKFLOW_ID)
        store.close()
    assert repo_is_empty(dbname)


def repo_is_empty(dbname: str) -> bool:
    with connect(dbname) as conn:
        row = conn.execute(
            "SELECT count(*) FROM workflow_versions WHERE workflow_id = %s", (WORKFLOW_ID,)
        ).fetchone()
    return row is not None and row[0] == 0


def step_ensure_database_creates_a_missing_database() -> None:
    dbname = f"sosho_ensure_{uuid.uuid4().hex[:12]}"
    url = database_url(dbname)
    try:
        assert not database_exists(dbname)
        ensure_database(url)
        assert database_exists(dbname)
        ensure_database(url)
        assert database_exists(dbname)
    finally:
        drop_database(dbname)
    assert not database_exists(dbname)
