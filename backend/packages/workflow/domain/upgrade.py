from pydantic import JsonValue

from backend.packages.workflow.domain.upgrade_human import to_schema_5
from backend.packages.workflow.domain.upgrade_names import drop_end_outputs, to_schema_3
from backend.packages.workflow.domain.upgrade_schedule import to_schema_4

PORT_LISTS = ("inputs", "outputs")


def _without_required(ports: JsonValue) -> JsonValue:
    if not isinstance(ports, list):
        return ports
    return [
        {k: v for k, v in port.items() if k != "required"} if isinstance(port, dict) else port
        for port in ports
    ]


def upgrade_node(node: JsonValue, keep_ports: bool) -> JsonValue:
    return drop_end_outputs(_upgrade_node(node, keep_ports))


def _upgrade_node(node: JsonValue, keep_ports: bool) -> JsonValue:
    if not isinstance(node, dict):
        return node
    found = {k: v for k, v in node.items() if keep_ports or k not in PORT_LISTS}
    if keep_ports:
        for key in PORT_LISTS:
            if key in found:
                found[key] = _without_required(found[key])
    settings = node.get("settings")
    if isinstance(settings, dict):
        kept = {
            k: v
            for k, v in settings.items()
            if not (k == "prompt_base" and node.get("type") == "agent")
        }
        for key in PORT_LISTS:
            if key in kept:
                kept[key] = _without_required(kept[key])
        found["settings"] = kept
    return found


def _to_schema_2(data: dict[str, JsonValue], keep_ports: bool) -> dict[str, JsonValue]:
    nodes = data.get("nodes")
    found = dict(data)
    if isinstance(nodes, list):
        found["nodes"] = [upgrade_node(node, keep_ports) for node in nodes]
    found["schema"] = 2
    return found


def _upgrade(data: JsonValue, keep_ports: bool) -> JsonValue:
    if not isinstance(data, dict):
        return data
    schema = data.get("schema", 1)
    if schema == 1:
        data = _to_schema_2(data, keep_ports)
        schema = 2
    if schema == 2:
        data = to_schema_3(data)
        schema = 3
    if schema == 3:
        data = to_schema_4(data)
        schema = 4
    if schema == 4:
        return to_schema_5(data)
    return data


def upgrade(data: JsonValue) -> JsonValue:
    return _upgrade(data, keep_ports=False)


def upgrade_runtime(data: JsonValue) -> JsonValue:
    return _upgrade(data, keep_ports=True)
