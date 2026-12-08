import json
from datetime import datetime

from pydantic import JsonValue
from sqlalchemy import (
    Connection,
    Engine,
    delete,
    desc,
    insert,
    select,
    update,
)
from sqlalchemy.engine import RowMapping

from backend.database.codec import dump_json, load_json
from backend.database.engine import make_engine
from backend.database.event_log import EventLog
from backend.database.migrate import migrate
from backend.database.workflow.records import (
    EventKind,
    EventRecord,
    EventStatus,
    HumanRequest,
    NodeRunRecord,
    RunDetail,
    RunRecord,
    RunStatus,
    RunSummary,
    StopReason,
    Usage,
)
from backend.database.workflow.tables import (
    CATALOG,
    EVENTS,
    HUMAN_REQUESTS,
    NODE_RUNS,
    RUNS,
    SCHEMA,
)


def _run(row: RowMapping) -> RunRecord:
    values = {k: v for k, v in row.items() if k != "stopping"}
    return RunRecord.model_validate(
        {**values, "inputs": load_json(row["inputs"]), "outputs": load_json(row["outputs"])}
    )


def _node_run(row: RowMapping) -> NodeRunRecord:
    usage = Usage.model_validate_json(row["usage"]) if row["usage"] else None
    return NodeRunRecord.model_validate(
        {
            **row,
            "inputs": load_json(row["inputs"]),
            "outputs": load_json(row["outputs"]),
            "usage": usage,
        }
    )


def _event(row: RowMapping) -> EventRecord:
    return EventRecord.model_validate({**row, "outputs": load_json(row["outputs"])})


def _request(row: RowMapping) -> HumanRequest:
    values = {k: v for k, v in row.items() if k not in ("fields", "answer", "allow_reject")}
    return HumanRequest.model_validate(
        {**values, "fields": json.loads(row["fields"]), "values": load_json(row["answer"])}
    )


def _event_of(run_id: str, kind: EventKind, status: EventStatus, **more: object) -> EventRecord:
    return EventRecord.model_validate(
        {"seq": 0, "run_id": run_id, "kind": kind, "status": status, **more}
    )


class WorkflowStore:
    def __init__(self, url: str) -> None:
        self._engine: Engine = make_engine(url)
        self._events = EventLog(self._engine, EVENTS)

    @property
    def engine(self) -> Engine:
        return self._engine

    def create_tables(self) -> None:
        migrate(self._engine, [SCHEMA])

    def _add_event(self, conn: Connection, event_record: EventRecord) -> None:
        values = event_record.model_dump(exclude={"seq"})
        values["outputs"] = dump_json(event_record.outputs)
        self._events.append(conn, values)

    def close(self) -> None:
        self._engine.dispose()

    def begin_run(self, record: RunRecord) -> None:
        values = {
            **record.model_dump(),
            "inputs": dump_json(record.inputs),
            "outputs": dump_json(record.outputs),
        }
        with self._engine.begin() as conn:
            conn.execute(delete(RUNS).where(RUNS.c.id == record.id))
            conn.execute(insert(RUNS).values(**values))
            started = record.started_at
            self._add_event(conn, _event_of(record.id, "run_status", "running", started_at=started))

    def finish_run(self, run_id: str, summary: RunSummary, finished_at: datetime) -> None:
        values = {
            **summary.model_dump(),
            "outputs": dump_json(summary.outputs),
            "finished_at": finished_at,
        }
        done = _event_of(
            run_id,
            "run_status",
            summary.status,
            outputs=summary.outputs,
            error=summary.error,
            finished_at=finished_at,
        )
        with self._engine.begin() as conn:
            conn.execute(update(RUNS).where(RUNS.c.id == run_id).values(**values))
            self._add_event(conn, done)

    def mark_node_running(
        self,
        run_id: str,
        node_id: str,
        attempt: int,
        started_at: datetime,
        sub_run_id: str | None = None,
    ) -> None:
        running = _event_of(
            run_id,
            "node_status",
            "running",
            node_id=node_id,
            attempt=attempt,
            sub_run_id=sub_run_id,
            started_at=started_at,
        )
        with self._engine.begin() as conn:
            self._add_event(conn, running)

    def add_progress(self, progress: EventRecord) -> None:
        with self._engine.begin() as conn:
            self._add_event(conn, progress)

    def save_catalog(self, name: str, value: str, updated_at: datetime) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(CATALOG).where(CATALOG.c.name == name))
            conn.execute(insert(CATALOG).values(name=name, value=value, updated_at=updated_at))

    def read_catalog(self, name: str) -> str | None:
        with self._engine.connect() as conn:
            return conn.execute(select(CATALOG.c.value).where(CATALOG.c.name == name)).scalar()

    def save_node_run(self, record: NodeRunRecord) -> None:
        values = {
            **record.model_dump(),
            "inputs": dump_json(record.inputs),
            "outputs": dump_json(record.outputs),
            "usage": record.usage.model_dump_json() if record.usage else None,
            "reason": record.reason.value if record.reason else None,
        }
        done = _event_of(
            record.run_id,
            "node_status",
            record.status,
            node_id=record.node_id,
            attempt=record.attempt,
            outputs=record.outputs,
            error=record.error,
            sub_run_id=record.sub_run_id,
            started_at=record.started_at,
            finished_at=record.finished_at,
        )
        with self._engine.begin() as conn:
            conn.execute(delete(NODE_RUNS).where(NODE_RUNS.c.id == record.id))
            conn.execute(insert(NODE_RUNS).values(**values))
            self._add_event(conn, done)

    def read_run(self, run_id: str) -> RunDetail | None:
        with self._engine.connect() as conn:
            row = conn.execute(select(RUNS).where(RUNS.c.id == run_id)).mappings().first()
            if row is None:
                return None
            query = (
                select(NODE_RUNS)
                .where(NODE_RUNS.c.run_id == run_id)
                .order_by(NODE_RUNS.c.started_at, NODE_RUNS.c.attempt, NODE_RUNS.c.node_id)
            )
            history = [_node_run(r) for r in conn.execute(query).mappings()]
            newest: dict[str, NodeRunRecord] = {}
            for record in history:
                known = newest.get(record.node_id)
                if known is None or record.attempt >= known.attempt:
                    newest[record.node_id] = record
            kept = [r for r in history if newest[r.node_id] is r]
            return RunDetail(run=_run(row), node_runs=kept, history=history)

    def list_runs(
        self, workflow_id: str, limit: int, offset: int, include_sub_runs: bool = False
    ) -> list[RunRecord]:
        query = select(RUNS).where(RUNS.c.workflow_id == workflow_id)
        if not include_sub_runs:
            query = query.where(RUNS.c.parent_run_id.is_(None))
        query = query.order_by(desc(RUNS.c.started_at), RUNS.c.id).limit(limit).offset(offset)
        with self._engine.connect() as conn:
            return [_run(row) for row in conn.execute(query).mappings()]

    def list_all_runs(
        self, limit: int, offset: int, status: RunStatus | None = None
    ) -> list[RunRecord]:
        query = select(RUNS).where(RUNS.c.parent_run_id.is_(None))
        if status is not None:
            query = query.where(RUNS.c.status == status)
        query = query.order_by(desc(RUNS.c.started_at), RUNS.c.id).limit(limit).offset(offset)
        with self._engine.connect() as conn:
            return [_run(row) for row in conn.execute(query).mappings()]

    def workflow_runs(self, workflow_id: str) -> list[tuple[str, str]]:
        query = select(RUNS.c.id, RUNS.c.status)
        with self._engine.connect() as conn:
            found = [
                (r[0], r[1]) for r in conn.execute(query.where(RUNS.c.workflow_id == workflow_id))
            ]
            frontier = [run_id for run_id, _ in found]
            while frontier:
                children = conn.execute(query.where(RUNS.c.parent_run_id.in_(frontier)))
                known = {run_id for run_id, _ in found}
                fresh = [(r[0], r[1]) for r in children if r[0] not in known]
                found += fresh
                frontier = [run_id for run_id, _ in fresh]
        return found

    def forget_runs(self, run_ids: list[str]) -> None:
        with self._engine.begin() as conn:
            conn.execute(delete(EVENTS).where(EVENTS.c.run_id.in_(run_ids)))
            conn.execute(delete(HUMAN_REQUESTS).where(HUMAN_REQUESTS.c.run_id.in_(run_ids)))
            conn.execute(delete(NODE_RUNS).where(NODE_RUNS.c.run_id.in_(run_ids)))
            conn.execute(delete(RUNS).where(RUNS.c.id.in_(run_ids)))

    def events_after(self, run_id: str, after: int, limit: int = 500) -> list[EventRecord]:
        return [_event(row) for row in self._events.rows_after([run_id], after, limit)]

    def run_tree(self, run_id: str) -> list[str]:
        found = [run_id]
        frontier = [run_id]
        with self._engine.connect() as conn:
            while frontier:
                query = select(RUNS.c.id).where(RUNS.c.parent_run_id.in_(frontier))
                frontier = [r for r in conn.execute(query).scalars() if r not in found]
                found += frontier
        return found

    def tree_events_after(self, run_id: str, after: int, limit: int = 500) -> list[EventRecord]:
        rows = self._events.rows_after(self.run_tree(run_id), after, limit)
        return [_event(row) for row in rows]

    def reopen_runs(self, run_ids: list[str], now: datetime) -> None:
        marked = select(NODE_RUNS.c.id, NODE_RUNS.c.run_id, NODE_RUNS.c.node_id).where(
            NODE_RUNS.c.run_id.in_(run_ids),
            NODE_RUNS.c.status == "not_run",
            NODE_RUNS.c.reason == StopReason.PERSON_CANCELLED,
        )
        with self._engine.begin() as conn:
            found = [tuple(row) for row in conn.execute(marked)]
            ids = [row[0] for row in found]
            conn.execute(delete(NODE_RUNS).where(NODE_RUNS.c.id.in_(ids)))
            waiting = conn.execute(
                select(HUMAN_REQUESTS).where(
                    HUMAN_REQUESTS.c.id.in_(ids), HUMAN_REQUESTS.c.status == "cancelled"
                )
            ).mappings()
            for request in [_request(row) for row in waiting]:
                conn.execute(
                    update(HUMAN_REQUESTS)
                    .where(HUMAN_REQUESTS.c.id == request.id)
                    .values(status="pending", answer=dump_json({}), answered_at=None)
                )
                opened = _event_of(
                    request.run_id,
                    "node_status",
                    "waiting",
                    node_id=request.node_id,
                    attempt=request.attempt,
                    started_at=request.created_at,
                )
                self._add_event(conn, opened)
            for run_id in run_ids:
                query = update(RUNS).where(RUNS.c.id == run_id, RUNS.c.status == "cancelled")
                reopened = conn.execute(
                    query.values(status="running", error=None, finished_at=None, stopping=False)
                )
                if reopened.rowcount == 1:
                    self._add_event(
                        conn, _event_of(run_id, "run_status", "running", started_at=now)
                    )

    def mark_stopping(self, run_id: str) -> None:
        with self._engine.begin() as conn:
            conn.execute(update(RUNS).where(RUNS.c.id == run_id).values(stopping=True))

    def is_stopping(self, run_id: str) -> bool:
        query = select(RUNS.c.status, RUNS.c.stopping, RUNS.c.parent_run_id)
        current: str | None = run_id
        with self._engine.connect() as conn:
            while current is not None:
                row = conn.execute(query.where(RUNS.c.id == current)).first()
                if row is None or row[0] != "running":
                    return False
                if row[1]:
                    return True
                current = row[2]
        return False

    def run_status(self, run_id: str) -> str | None:
        with self._engine.connect() as conn:
            return conn.execute(select(RUNS.c.status).where(RUNS.c.id == run_id)).scalar()

    def run_workflow_id(self, run_id: str) -> str | None:
        with self._engine.connect() as conn:
            return conn.execute(select(RUNS.c.workflow_id).where(RUNS.c.id == run_id)).scalar()

    def open_request(self, request: HumanRequest) -> None:
        values = {
            **request.model_dump(mode="json", exclude={"fields", "values"}),
            "created_at": request.created_at,
            "answered_at": None,
            "fields": json.dumps([f.model_dump(mode="json") for f in request.fields]),
            "answer": dump_json(request.values),
            "allow_reject": True,
        }
        waiting = _event_of(
            request.run_id,
            "node_status",
            "waiting",
            node_id=request.node_id,
            attempt=request.attempt,
            started_at=request.created_at,
        )
        with self._engine.begin() as conn:
            conn.execute(delete(HUMAN_REQUESTS).where(HUMAN_REQUESTS.c.id == request.id))
            conn.execute(insert(HUMAN_REQUESTS).values(**values))
            self._add_event(conn, waiting)

    def read_request(self, request_id: str) -> HumanRequest | None:
        query = select(HUMAN_REQUESTS).where(HUMAN_REQUESTS.c.id == request_id)
        with self._engine.connect() as conn:
            row = conn.execute(query).mappings().first()
        return None if row is None else _request(row)

    def pending_requests(self, run_id: str | None = None) -> list[HumanRequest]:
        query = select(HUMAN_REQUESTS).where(HUMAN_REQUESTS.c.status == "pending")
        if run_id is not None:
            query = query.where(HUMAN_REQUESTS.c.run_id.in_(self.run_tree(run_id)))
        query = query.order_by(HUMAN_REQUESTS.c.created_at, HUMAN_REQUESTS.c.id)
        with self._engine.connect() as conn:
            return [_request(row) for row in conn.execute(query).mappings()]

    def waiting_counts(self) -> dict[str, int]:
        pending = select(HUMAN_REQUESTS.c.run_id).where(HUMAN_REQUESTS.c.status == "pending")
        roots: dict[str, set[str]] = {}
        with self._engine.connect() as conn:
            for run_id in set(conn.execute(pending).scalars()):
                root = self._root_run(conn, run_id)
                if root is not None:
                    roots.setdefault(root[1], set()).add(root[0])
        return {workflow_id: len(runs) for workflow_id, runs in roots.items()}

    def _root_run(self, conn: Connection, run_id: str) -> tuple[str, str] | None:
        found: tuple[str, str] | None = None
        current: str | None = run_id
        seen: set[str] = set()
        while current is not None and current not in seen:
            seen.add(current)
            query = select(RUNS.c.id, RUNS.c.workflow_id, RUNS.c.parent_run_id)
            row = conn.execute(query.where(RUNS.c.id == current)).first()
            if row is None:
                break
            found = (row[0], row[1])
            current = row[2]
        return found

    def answer_request(
        self, request_id: str, status: str, values: dict[str, JsonValue], answered_at: datetime
    ) -> bool:
        query = (
            update(HUMAN_REQUESTS)
            .where(HUMAN_REQUESTS.c.id == request_id, HUMAN_REQUESTS.c.status == "pending")
            .values(status=status, answer=dump_json(values), answered_at=answered_at)
        )
        with self._engine.begin() as conn:
            return conn.execute(query).rowcount == 1

    def cancel_requests(self, run_id: str, answered_at: datetime) -> list[HumanRequest]:
        tree = self.run_tree(run_id)
        pending = select(HUMAN_REQUESTS).where(
            HUMAN_REQUESTS.c.status == "pending", HUMAN_REQUESTS.c.run_id.in_(tree)
        )
        pending = pending.order_by(HUMAN_REQUESTS.c.created_at, HUMAN_REQUESTS.c.id)
        with self._engine.begin() as conn:
            found = [_request(row) for row in conn.execute(pending).mappings()]
            if not found:
                return []
            conn.execute(
                update(HUMAN_REQUESTS)
                .where(
                    HUMAN_REQUESTS.c.id.in_([request.id for request in found]),
                    HUMAN_REQUESTS.c.status == "pending",
                )
                .values(status="cancelled", answered_at=answered_at)
            )
        return [request.model_copy(update={"status": "cancelled"}) for request in found]

    def unfinished_answers(self, run_id: str | None = None) -> list[HumanRequest]:
        finished = select(NODE_RUNS.c.id).where(NODE_RUNS.c.id == HUMAN_REQUESTS.c.id)
        query = select(HUMAN_REQUESTS).where(
            HUMAN_REQUESTS.c.status != "pending", ~finished.exists()
        )
        if run_id is not None:
            query = query.where(HUMAN_REQUESTS.c.run_id == run_id)
        query = query.order_by(HUMAN_REQUESTS.c.created_at, HUMAN_REQUESTS.c.id)
        with self._engine.connect() as conn:
            return [_request(row) for row in conn.execute(query).mappings()]

    def reopen_request(self, request_id: str) -> None:
        query = (
            update(HUMAN_REQUESTS)
            .where(HUMAN_REQUESTS.c.id == request_id)
            .values(status="pending", answer=dump_json({}), answered_at=None)
        )
        with self._engine.begin() as conn:
            conn.execute(query)
