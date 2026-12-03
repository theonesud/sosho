from collections.abc import Callable
from datetime import UTC, datetime

from pydantic import JsonValue

from sosho_flow import node_context
from sosho_flow.errors import NodeError
from sosho_flow.executors import EXECUTORS
from sosho_flow.fit import fit_inputs, fit_outputs, input_ports
from sosho_flow.model import Node, StartNode
from sosho_flow.node_context import NodeContext
from sosho_flow.records import InputProblem, NodeRunRecord, NodeStatus


def utc_now() -> datetime:
    return datetime.now(UTC)


def node_run_id(run_id: str, node_id: str, attempt: int) -> str:
    return f"{run_id}:{node_id}:{attempt}"


def problem_text(node: Node, kind: str, problems: list[InputProblem]) -> str:
    details = "; ".join(p.message for p in problems)
    return f"Node {node.id}: {kind} value is wrong. {details}"


async def _outputs(
    node: Node, inputs: dict[str, JsonValue]
) -> tuple[dict[str, JsonValue], str | None]:
    try:
        produced = await EXECUTORS[node.type].run(node, inputs)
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
