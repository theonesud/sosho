from dbos import DBOS

RUN_NAME = "workflow_run"
NODE_NAME = "workflow_node"
RERUN_NAME = "workflow_rerun"
TICK_NAME = "workflow_schedule_tick"
ACTIVE_STATUSES = ["PENDING", "ENQUEUED"]
FINISHED_STATUSES = ["SUCCESS", "ERROR", "CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"]
RESUMABLE = ("CANCELLED", "MAX_RECOVERY_ATTEMPTS_EXCEEDED")
DBOS_CHUNK = 50


async def dbos_status(run_id: str) -> str | None:
    found = await DBOS.list_workflows_async(
        workflow_ids=[run_id], load_input=False, load_output=False
    )
    return found[0].status if found else None


async def resumable_children(run_id: str) -> list[tuple[str, str | None]]:
    children = await DBOS.list_workflows_async(
        parent_workflow_id=run_id, load_input=False, load_output=False
    )
    found: list[tuple[str, str | None]] = []
    for child in children:
        found.extend(await resumable_children(child.workflow_id))
        if child.status in RESUMABLE:
            found.append((child.workflow_id, child.queue_name))
    return found


async def forget_dbos_rows(run_ids: list[str]) -> None:
    for start in range(0, len(run_ids), DBOS_CHUNK):
        chunk = run_ids[start : start + DBOS_CHUNK]
        found = await DBOS.list_workflows_async(
            workflow_id_prefix=chunk, load_input=False, load_output=False
        )
        ids = [item.workflow_id for item in found]
        if ids:
            await DBOS.delete_workflows_async(ids, delete_children=True)
