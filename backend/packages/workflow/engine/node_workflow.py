import asyncio

from dbos import DBOS
from pydantic import JsonValue, TypeAdapter

from backend.common.clock import utc_now
from backend.packages.workflow.domain.nodes import HumanNode, Node, WorkflowNode
from backend.packages.workflow.domain.upgrade import upgrade_node
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import human_node, subflow_node
from backend.packages.workflow.engine.dbos_admin import NODE_NAME, RERUN_NAME
from backend.packages.workflow.engine.messages import DONE_TOPIC, step
from backend.packages.workflow.engine.payloads import NodePayload, RerunPayload
from backend.packages.workflow.engine.step import execute_node

NODE = TypeAdapter[Node](Node)


async def _node_body(
    run_id: str, node: dict[str, JsonValue], values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    parsed = NODE.validate_python(upgrade_node(node, keep_ports=True))
    store = engine_context.current().store
    await asyncio.to_thread(store.mark_node_running, run_id, parsed.id, attempt, utc_now())
    record = await execute_node(run_id, parsed, values, attempt)
    if await asyncio.to_thread(store.run_status, run_id) != "cancelled":
        await asyncio.to_thread(store.save_node_run, record)
    return record.model_dump(mode="json")


async def dispatch_node(
    run_id: str, node: Node, values: dict[str, JsonValue], attempt: int
) -> dict[str, JsonValue]:
    if isinstance(node, HumanNode):
        return await human_node.run(run_id, node, values, attempt)
    if isinstance(node, WorkflowNode):
        return await subflow_node.run(run_id, node, values, attempt)
    return await DBOS.run_step_async(
        step(f"node:{node.id}"),
        _node_body,
        run_id,
        node.model_dump(mode="json"),
        values,
        attempt,
    )


@DBOS.workflow(name=NODE_NAME)
async def node_workflow(payload: dict[str, JsonValue]) -> None:
    job = NodePayload.model_validate(payload)
    record = await dispatch_node(job.run_id, job.node, job.values, job.attempt)
    await DBOS.send_async(job.parent_id, record, topic=DONE_TOPIC)


@DBOS.workflow(name=RERUN_NAME)
async def rerun_workflow(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    job = RerunPayload.model_validate(payload)
    return await dispatch_node(job.run_id, job.node, job.inputs, job.attempt)
