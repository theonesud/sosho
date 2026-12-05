import asyncio

from dbos import DBOS

from sosho_flow import service
from sosho_flow.errors import ConflictError, NotFoundError
from sosho_flow.run_folder import remove_run_folders

ACTIVE_MESSAGE = "This workflow has an active run. Cancel the run, then delete the workflow."
DBOS_CHUNK = 50


async def forget_dbos_rows(run_ids: list[str]) -> None:
    for start in range(0, len(run_ids), DBOS_CHUNK):
        chunk = run_ids[start : start + DBOS_CHUNK]
        found = await DBOS.list_workflows_async(
            workflow_id_prefix=chunk, load_input=False, load_output=False
        )
        ids = [item.workflow_id for item in found]
        if ids:
            await DBOS.delete_workflows_async(ids, delete_children=True)


async def delete_workflow(workflow_id: str) -> None:
    active = service.current()
    if await asyncio.to_thread(active.workflows.get, workflow_id) is None:
        raise NotFoundError(f"Workflow {workflow_id} was not found.")
    runs = await asyncio.to_thread(active.store.workflow_runs, workflow_id)
    if any(status == "running" for _, status in runs):
        raise ConflictError(ACTIVE_MESSAGE)
    run_ids = [run_id for run_id, _ in runs]
    await forget_dbos_rows(run_ids)
    await asyncio.to_thread(active.store.forget_runs, run_ids)
    await asyncio.to_thread(remove_run_folders, active.settings.runs_dir, run_ids)
    await asyncio.to_thread(active.workflows.delete, workflow_id)
