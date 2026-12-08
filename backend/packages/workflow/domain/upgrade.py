from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import SCHEMA_VERSION

PORT_LISTS = ("inputs", "outputs")


def _without_required(ports: JsonValue) -> JsonValue:
    if not isinstance(ports, list):
        return ports
    return [
        {k: v for k, v in port.items() if k != "required"} if isinstance(port, dict) else port
        for port in ports
    ]


def upgrade_node(node: JsonValue, keep_ports: bool) -> JsonValue:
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


def _upgrade(data: JsonValue, keep_ports: bool) -> JsonValue:
    if not isinstance(data, dict) or data.get("schema", 1) != 1:
        return data
    nodes = data.get("nodes")
    found = dict(data)
    if isinstance(nodes, list):
        found["nodes"] = [upgrade_node(node, keep_ports) for node in nodes]
    found["schema"] = SCHEMA_VERSION
    return found


def upgrade(data: JsonValue) -> JsonValue:
    return _upgrade(data, keep_ports=False)


def upgrade_runtime(data: JsonValue) -> JsonValue:
    return _upgrade(data, keep_ports=True)
