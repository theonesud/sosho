from pydantic import JsonValue

from backend.packages.workflow.domain.names import data_name, source_name
from backend.packages.workflow.domain.rewrite import Json, rename_into_open, settings_of, text_of

OLD_ANSWER = "answer"
TITLE_LIMIT = 50


def _name_of(node: Json) -> str:
    return data_name(text_of(node.get("title")), text_of(node.get("type")))


def drop_end_outputs(node: JsonValue) -> JsonValue:
    if not isinstance(node, dict) or node.get("type") != "end":
        return node
    settings = node.get("settings")
    if not isinstance(settings, dict):
        return node
    kept = {k: v for k, v in settings.items() if k != "outputs"}
    return {**node, "settings": kept}


def _unique_titles(nodes: list[Json]) -> list[Json]:
    seen: set[str] = set()
    repeated: list[int] = []
    for index, node in enumerate(nodes):
        name = _name_of(node)
        if name in seen:
            repeated.append(index)
        seen.add(name)
    found = list(nodes)
    for index in repeated:
        node = nodes[index]
        kind = text_of(node.get("type"))
        base = (text_of(node.get("title")) or kind.capitalize())[:TITLE_LIMIT]
        count = 2
        while data_name(f"{base} {count}", kind) in seen:
            count += 1
        title = f"{base} {count}"
        seen.add(data_name(title, kind))
        found[index] = {**node, "title": title}
    return found


def _answer_names(nodes: list[Json]) -> dict[str, str]:
    return {
        text_of(node.get("id")): _name_of(node)
        for node in nodes
        if node.get("type") == "agent" and not settings_of(node).get("output_fields")
    }


def _rename_answer(wire: Json, names: dict[str, str]) -> Json:
    new = names.get(text_of(wire.get("from_node")))
    port = text_of(wire.get("from_port"))
    if new is None or not (port == OLD_ANSWER or port.startswith(f"{OLD_ANSWER}.")):
        return wire
    return {**wire, "from_port": new + port[len(OLD_ANSWER) :]}


def _renamed(wire: Json) -> bool:
    return text_of(wire.get("to_port")) != source_name(text_of(wire.get("from_port")))


def _dicts(value: JsonValue) -> list[Json] | None:
    if not isinstance(value, list):
        return None
    found = [item for item in value if isinstance(item, dict)]
    return found if len(found) == len(value) else None


def to_schema_3(data: Json) -> Json:
    found: Json = {**data, "schema": 3}
    nodes, wires = _dicts(data.get("nodes")), _dicts(data.get("wires"))
    if nodes is None or wires is None:
        return found
    titled = _unique_titles(nodes)
    names = _answer_names(titled)
    answered = [_rename_answer(w, names) for w in wires]
    final_nodes, final_wires = rename_into_open(titled, answered, _renamed)
    found["nodes"] = [drop_end_outputs(n) for n in final_nodes]
    found["wires"] = list(final_wires)
    return found
