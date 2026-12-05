import asyncio

from dbos import DBOS

from sosho_flow import service
from sosho_flow.errors import ConflictError, NotFoundError
from sosho_flow.node_run import node_run_id, utc_now
from sosho_flow.records import NodeRunRecord, RunRecord, RunSummary
from sosho_flow.store import FlowStore

CANCEL_MARK = "because a person cancelled the run."
RUN_CANCELLED = "Run cancelled by person"
RESUMABLE = ("CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED")


def _unfinished_nodes(active: service.Service, run: RunRecord, children: list[RunRecord]) -> None:
    found = active.workflows.get_version(run.workflow_id, run.version)
    if found is None:
        return
    detail = active.store.read_run(run.id)
    known = {r.node_id for r in detail.history} if detail else set[str]()
    now = utc_now()
    for node in found.workflow.nodes:
        if node.id in known:
            continue
        sub = next((c.id for c in children if c.parent_node_id == node.id), None)
        record = NodeRunRecord(
            id=node_run_id(run.id, node.id, 1),
            run_id=run.id,
            node_id=node.id,
            attempt=1,
            status="not_run",
            error=f"Node {node.id} did not finish {CANCEL_MARK}",
            sub_run_id=sub,
            started_at=now,
            finished_at=now,
        )
        active.store.save_node_run(record)


def record_cancel(active: service.Service, run_id: str) -> None:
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


async def _checked(store: FlowStore, run_id: str) -> str:
    status = await asyncio.to_thread(store.run_status, run_id)
    if status is None:
        raise NotFoundError(f"Run {run_id} was not found.")
    return status


async def dbos_status(run_id: str) -> str | None:
    found = await DBOS.list_workflows_async(
        workflow_ids=[run_id], load_input=False, load_output=False
    )
    return found[0].status if found else None


async def cancel_run(run_id: str) -> None:
    active = service.current()
    if await _checked(active.store, run_id) != "running":
        raise ConflictError(f"Run {run_id} is not running.")
    detail = await asyncio.to_thread(active.store.read_run, run_id)
    if detail is not None and detail.run.parent_run_id is not None:
        raise ConflictError(f"Run {run_id} is a sub-run. Cancel its parent run.")
    await DBOS.cancel_workflow_async(run_id, cancel_children=True)
    await asyncio.to_thread(record_cancel, active, run_id)


async def _resumable_children(run_id: str) -> list[tuple[str, str | None]]:
    children = await DBOS.list_workflows_async(
        parent_workflow_id=run_id, load_input=False, load_output=False
    )
    found: list[tuple[str, str | None]] = []
    for child in children:
        found.extend(await _resumable_children(child.workflow_id))
        if child.status in RESUMABLE:
            found.append((child.workflow_id, child.queue_name))
    return found


async def resume_run(run_id: str) -> None:
    active = service.current()
    status = await _checked(active.store, run_id)
    state = await dbos_status(run_id)
    if status != "cancelled" and not (status == "running" and state in RESUMABLE):
        raise ConflictError(f"Run {run_id} cannot resume. Only a cancelled run can resume.")
    if status == "cancelled":
        tree = await asyncio.to_thread(active.store.run_tree, run_id)
        await asyncio.to_thread(active.store.reopen_runs, tree, CANCEL_MARK, utc_now())
    for child_id, queue in await _resumable_children(run_id):
        await DBOS.resume_workflow_async(child_id, queue_name=queue)
    await DBOS.resume_workflow_async(run_id)
