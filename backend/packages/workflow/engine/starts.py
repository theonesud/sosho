import asyncio
from uuid import uuid4

from dbos import DBOS, SetWorkflowID, WorkflowHandleAsync
from pydantic import JsonValue

from backend.database.workflow.records import RunDetail
from backend.packages.workflow.domain.check import check_workflow
from backend.packages.workflow.domain.fit import fit_inputs, input_ports
from backend.packages.workflow.domain.load import fill_ports
from backend.packages.workflow.domain.nodes import StartNode, Workflow
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.payloads import RunPayload
from backend.packages.workflow.engine.run_loop import run_workflow


def check_refusal(workflow: Workflow, resolver: Resolver) -> Refusal | None:
    problems = check_workflow(workflow, resolver).problems
    if problems:
        return Refusal("The workflow has problems. Fix them first.", problems=problems)
    return None


async def start_run(
    workflow: Workflow,
    version: int,
    inputs: dict[str, JsonValue],
    resolver: Resolver,
    run_id: str | None = None,
) -> str | Refusal:
    refusal = check_refusal(workflow, resolver)
    if refusal is not None:
        return refusal
    workflow = fill_ports(workflow, resolver)
    start = next(node for node in workflow.nodes if isinstance(node, StartNode))
    fitted, bad = fit_inputs(input_ports(start), inputs)
    if bad:
        return Refusal("The run inputs do not fit the Start inputs.", inputs=bad)
    chosen = run_id or uuid4().hex
    payload = RunPayload(workflow=workflow, version=version, inputs=fitted)
    with SetWorkflowID(chosen):
        await DBOS.start_workflow_async(run_workflow, payload.model_dump(mode="json"))
    return chosen


async def read_run(run_id: str) -> RunDetail | None:
    return await asyncio.to_thread(engine_context.current().store.read_run, run_id)


async def wait_run(run_id: str) -> RunDetail:
    handle: WorkflowHandleAsync[dict[str, JsonValue]] = await DBOS.retrieve_workflow_async(run_id)
    await handle.get_result()
    detail = await read_run(run_id)
    if detail is None:
        raise LookupError(f"Run {run_id} has no record.")
    return detail
