from collections.abc import Callable
from datetime import datetime

from pydantic import JsonValue

from backend.common.clock import utc_now
from backend.database.workflow.records import NodeRunRecord, NodeStatus
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.fit import fit_inputs, fit_outputs, input_ports
from backend.packages.workflow.domain.nodes import Node, StartNode
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import node_context
from backend.packages.workflow.engine.ids import node_run_id
from backend.packages.workflow.engine.node_context import NodeContext
from backend.packages.workflow.engine.outcomes import problem_text


async def _outputs(
    node: Node, inputs: dict[str, JsonValue]
) -> tuple[dict[str, JsonValue], str | None]:
    executor = engine_context.current().executors.get(node.type)
    if executor is None:
        return {}, f"Node {node.id}: A {node.type} node runs only in the workflow host worker."
    try:
        produced = await executor.run(node, inputs)
    except NodeError as error:
        return {}, f"Node {node.id}: {error}"
    except Exception as error:
        return {}, f"Node {node.id}: {type(error).__name__}: {error}"
    expected = node.outputs
    if isinstance(node, StartNode):
        expected = [port for port in expected if port.name in produced]
    outputs, problems = fit_outputs(expected, produced)
    if problems:
        return {}, problem_text(node, "output", problems)
    return outputs, None


async def execute_node(
    run_id: str,
    node: Node,
    values: dict[str, JsonValue],
    attempt: int,
    clock: Callable[[], datetime] = utc_now,
) -> NodeRunRecord:
    started = clock()
    inputs, bad = fit_inputs(input_ports(node), values)
    error: str | None = problem_text(node, "input", bad) if bad else None
    outputs: dict[str, JsonValue] = {}
    context = NodeContext(run_id, node.id, attempt, started)
    if error is None:
        token = node_context.install(context)
        try:
            outputs, error = await _outputs(node, inputs)
        finally:
            node_context.reset(token)
    status: NodeStatus = "failed" if error else "done"
    return NodeRunRecord(
        id=node_run_id(run_id, node.id, attempt),
        run_id=run_id,
        node_id=node.id,
        attempt=attempt,
        status=status,
        inputs=values if bad else inputs,
        outputs=outputs,
        error=error,
        usage=context.usage,
        started_at=started,
        finished_at=clock(),
    )
