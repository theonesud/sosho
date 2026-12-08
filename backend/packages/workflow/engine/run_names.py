from pydantic import JsonValue

from backend.database.workflow.records import NodeRunRecord
from backend.packages.workflow.domain.names import node_data_name
from backend.packages.workflow.domain.nodes import SCHEMA_VERSION, AgentNode, Workflow

OLD_ANSWER = "answer"
type Renames = dict[str, dict[str, str]]


class RunRenames:
    def __init__(self, inputs: Renames, outputs: Renames) -> None:
        self.inputs = inputs
        self.outputs = outputs


def _text(value: JsonValue) -> str:
    return value if isinstance(value, str) else ""


def _old_wires(raw: JsonValue) -> list[dict[str, JsonValue]]:
    wires = raw.get("wires") if isinstance(raw, dict) else None
    if not isinstance(wires, list):
        return []
    return [wire for wire in wires if isinstance(wire, dict)]


def _is_old(raw: JsonValue) -> bool:
    if not isinstance(raw, dict):
        return False
    schema = raw.get("schema", 1)
    return isinstance(schema, int) and schema < SCHEMA_VERSION


def run_renames(raw: JsonValue, upgraded: Workflow) -> RunRenames:
    inputs: Renames = {}
    outputs: Renames = {}
    old = _old_wires(raw)
    if _is_old(raw) and len(old) == len(upgraded.wires):
        for before, after in zip(old, upgraded.wires, strict=True):
            if (_text(before.get("from_node")), _text(before.get("to_node"))) != (
                after.from_node,
                after.to_node,
            ):
                continue
            head = _text(before.get("from_port")).split(".", 1)[0]
            inputs.setdefault(after.to_node, {})[_text(before.get("to_port"))] = after.to_port
            outputs.setdefault(after.from_node, {})[head] = after.from_port.split(".", 1)[0]
    if _is_old(raw):
        for node in upgraded.nodes:
            if isinstance(node, AgentNode) and not node.settings.output_fields:
                outputs.setdefault(node.id, {}).setdefault(OLD_ANSWER, node_data_name(node))
    return RunRenames(inputs, outputs)


def _map_keys(values: dict[str, JsonValue], plan: dict[str, str] | None) -> dict[str, JsonValue]:
    if not plan:
        return values
    current = set(plan.values())
    if not any(key in plan and plan[key] != key and key not in current for key in values):
        return values
    return {plan.get(key, key): value for key, value in values.items()}


def rename_node_run(record: NodeRunRecord, renames: RunRenames) -> NodeRunRecord:
    return record.model_copy(
        update={
            "inputs": _map_keys(record.inputs, renames.inputs.get(record.node_id)),
            "outputs": _map_keys(record.outputs, renames.outputs.get(record.node_id)),
        }
    )


def rename_run_outputs(
    values: dict[str, JsonValue], end_ids: list[str], renames: RunRenames
) -> dict[str, JsonValue]:
    for end_id in end_ids:
        values = _map_keys(values, renames.inputs.get(end_id))
    return values
