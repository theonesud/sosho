from pydantic import JsonValue

from backend.packages.workflow.domain.rewrite import Json, settings_of


def _method_values(node: Json) -> Json:
    method = settings_of(node).get("method")
    if not isinstance(method, dict) or method.get("kind") != "schedule":
        return {}
    values = method.get("values")
    return values if isinstance(values, dict) else {}


def _structured(method: JsonValue) -> JsonValue:
    if not isinstance(method, dict) or method.get("kind") != "schedule":
        return method
    cron = method.get("cron")
    return {"kind": "schedule", "every": "cron", "cron": cron, "timezone": "UTC"}


def _with_default(port: JsonValue, values: Json) -> JsonValue:
    if not isinstance(port, dict):
        return port
    name = port.get("name")
    if isinstance(name, str) and port.get("default") is None and name in values:
        return {**port, "default": values[name]}
    return port


def _start(node: Json) -> Json:
    settings = settings_of(node)
    values = _method_values(node)
    found: Json = dict(settings)
    if "method" in settings:
        found["method"] = _structured(settings["method"])
    inputs = settings.get("inputs")
    if isinstance(inputs, list):
        found["inputs"] = [_with_default(port, values) for port in inputs]
    return {**node, "settings": found}


def to_schema_4(data: Json) -> Json:
    found: Json = {**data, "schema": 4}
    nodes = data.get("nodes")
    if isinstance(nodes, list):
        found["nodes"] = [
            _start(node) if isinstance(node, dict) and node.get("type") == "start" else node
            for node in nodes
        ]
    return found
