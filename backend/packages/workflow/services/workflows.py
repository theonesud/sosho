import asyncio

from backend.packages.workflow.domain.errors import ConflictError, NotFoundError
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.dbos_admin import forget_dbos_rows
from backend.packages.workflow.engine.paths import remove_run_folders

ACTIVE_MESSAGE = "This workflow has an active run. Cancel the run, then delete the workflow."


async def delete_workflow(workflow_id: str) -> None:
    active = engine_context.current()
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
