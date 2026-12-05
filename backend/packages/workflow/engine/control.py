import asyncio

from dbos import DBOS

from backend.common.clock import utc_now
from backend.database.workflow.records import RunRecord, RunSummary, StopReason
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.errors import ConflictError, NotFoundError
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.context import EngineContext
from backend.packages.workflow.engine.dbos_admin import RESUMABLE, dbos_status, resumable_children
from backend.packages.workflow.engine.outcomes import RUN_CANCELLED, not_run


def _unfinished_nodes(active: EngineContext, run: RunRecord, children: list[RunRecord]) -> None:
    found = active.workflows.get_version(run.workflow_id, run.version)
    if found is None:
        return
    detail = active.store.read_run(run.id)
    known = {r.node_id for r in detail.history} if detail else set[str]()
    for node in found.workflow.nodes:
        if node.id in known:
            continue
        sub = next((c.id for c in children if c.parent_node_id == node.id), None)
        text = f"Node {node.id} did not finish because a person cancelled the run."
        record = not_run(run.id, node.id, StopReason.PERSON_CANCELLED, text, sub_run_id=sub)
        active.store.save_node_run(record)


def record_cancel(active: EngineContext, run_id: str) -> None:
    store = active.store
    tree = store.run_tree(run_id)
    runs = [r for r in (store.read_run(i) for i in tree) if r is not None]
    store.cancel_requests(run_id, utc_now())
    for detail in reversed(runs):
        run = detail.run
        if run.status != "running":
            continue
        children = [d.run for d in runs if d.run.parent_run_id == run.id]
        _unfinished_nodes(active, run, children)
        summary = RunSummary(status="cancelled", error=RUN_CANCELLED)
        store.finish_run(run.id, summary, utc_now())


async def _checked(store: WorkflowStore, run_id: str) -> str:
    status = await asyncio.to_thread(store.run_status, run_id)
    if status is None:
        raise NotFoundError(f"Run {run_id} was not found.")
    return status


async def cancel_run(run_id: str) -> None:
    active = engine_context.current()
    if await _checked(active.store, run_id) != "running":
        raise ConflictError(f"Run {run_id} is not running.")
    detail = await asyncio.to_thread(active.store.read_run, run_id)
    if detail is not None and detail.run.parent_run_id is not None:
        raise ConflictError(f"Run {run_id} is a sub-run. Cancel its parent run.")
    await DBOS.cancel_workflow_async(run_id, cancel_children=True)
    await asyncio.to_thread(record_cancel, active, run_id)


async def resume_run(run_id: str) -> None:
    active = engine_context.current()
    status = await _checked(active.store, run_id)
    state = await dbos_status(run_id)
    if status != "cancelled" and not (status == "running" and state in RESUMABLE):
        raise ConflictError(f"Run {run_id} cannot resume. Only a cancelled run can resume.")
    if status == "cancelled":
        tree = await asyncio.to_thread(active.store.run_tree, run_id)
        await asyncio.to_thread(active.store.reopen_runs, tree, utc_now())
    for child_id, queue in await resumable_children(run_id):
        await DBOS.resume_workflow_async(child_id, queue_name=queue)
    await DBOS.resume_workflow_async(run_id)
