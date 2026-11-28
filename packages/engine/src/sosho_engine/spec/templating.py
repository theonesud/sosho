import json
import re
from collections import defaultdict, deque
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from enum import Enum

from pydantic import JsonValue

from sosho_engine.errors import NodeFailedError
from sosho_engine.spec.kinds import Condition, MapNode, Node, RouterNode
from sosho_engine.spec.models import Edge

PLACEHOLDER = re.compile(r"\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}")
NODE_REF = re.compile(r"^nodes\.([A-Za-z][A-Za-z0-9_-]*)")


class Absent(Enum):
    PATH = "absent"


ABSENT = Absent.PATH
ROOTS = ("input", "nodes", "loop")


def _walk(data: Mapping[str, JsonValue], path: str) -> JsonValue | Absent:
    current: JsonValue | Absent = dict(data)
    for part in path.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        elif isinstance(current, list) and part.isdigit() and int(part) < len(current):
            current = current[int(part)]
        else:
            return ABSENT
    return current


def resolve_path(data: Mapping[str, JsonValue], path: str) -> JsonValue:
    found = _walk(data, path)
    return None if found is ABSENT else found


def require_path(data: Mapping[str, JsonValue], path: str) -> JsonValue:
    found = _walk(data, path)
    if found is ABSENT:
        raise NodeFailedError(f"template path {path} is missing")
    return found


@dataclass(frozen=True)
class Reference:
    path: str

    @property
    def root(self) -> str:
        return self.path.split(".", maxsplit=1)[0]

    @property
    def node(self) -> str | None:
        match = NODE_REF.match(self.path) if self.root == "nodes" else None
        return match.group(1) if match else None

    @property
    def valid(self) -> bool:
        return self.root in ROOTS and (self.root != "nodes" or self.node is not None)


def _as_text(value: JsonValue) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return json.dumps(value, indent=2, sort_keys=True)


def render_template(template: str, data: Mapping[str, JsonValue]) -> str:
    return PLACEHOLDER.sub(lambda match: _as_text(require_path(data, match.group(1))), template)


def render_value(value: JsonValue, data: Mapping[str, JsonValue]) -> JsonValue:
    if isinstance(value, str):
        whole = PLACEHOLDER.fullmatch(value.strip())
        if whole is not None:
            return require_path(data, whole.group(1))
        return render_template(value, data)
    if isinstance(value, list):
        return [render_value(item, data) for item in value]
    if isinstance(value, dict):
        return {key: render_value(item, data) for key, item in value.items()}
    return value


def template_paths(value: JsonValue) -> list[str]:
    if isinstance(value, str):
        return PLACEHOLDER.findall(value)
    if isinstance(value, Sequence) and not isinstance(value, str):
        return [path for item in value for path in template_paths(item)]
    if isinstance(value, dict):
        return [path for item in value.values() for path in template_paths(item)]
    return []


def referenced_nodes(paths: Sequence[str]) -> set[str]:
    nodes = (Reference(path).node for path in paths)
    return {node for node in nodes if node is not None}


def map_items_path(node: MapNode) -> str:
    return node.items.strip().removeprefix("{{").removesuffix("}}").strip()


def template_references(node: Node) -> list[Reference]:
    paths = template_paths(node.model_dump(mode="json", exclude={"id", "name"}))
    if isinstance(node, MapNode):
        paths.append(map_items_path(node))
    return [Reference(path) for path in paths]


def node_references(node: Node) -> set[str]:
    paths = [ref.path for ref in template_references(node)]
    if isinstance(node, RouterNode):
        paths.extend(branch.when.path for branch in node.branches)
    return referenced_nodes(paths)


def _numbers(left: JsonValue, right: JsonValue) -> tuple[float, float] | None:
    numeric = (int, float)
    if isinstance(left, numeric) and isinstance(right, numeric):
        if isinstance(left, bool) or isinstance(right, bool):
            return None
        return float(left), float(right)
    return None


def _compare(op: str, left: JsonValue, right: JsonValue) -> bool:
    pair = _numbers(left, right)
    if pair is None:
        return False
    first, second = pair
    return {
        "gt": first > second,
        "gte": first >= second,
        "lt": first < second,
        "lte": first <= second,
    }[op]


def _contained(item: JsonValue, container: JsonValue) -> bool:
    if isinstance(container, list):
        return item in container
    if isinstance(container, str) and isinstance(item, str):
        return item in container
    return False


def evaluate(condition: Condition, data: Mapping[str, JsonValue]) -> bool:
    left = resolve_path(data, condition.path)
    right = render_value(condition.value, data)
    op = condition.op
    simple = {
        "eq": lambda: left == right,
        "ne": lambda: left != right,
        "truthy": lambda: bool(left),
        "exists": lambda: left is not None,
        "in": lambda: _contained(left, right),
        "contains": lambda: _contained(right, left),
    }
    if op in simple:
        return simple[op]()
    return _compare(op, left, right)


def adjacency(edges: Iterable[Edge], include_loops: bool) -> dict[str, list[str]]:
    result: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        if include_loops or not edge.loop:
            result[edge.source].append(edge.target)
    return result


def reachable(start: Iterable[str], adj: dict[str, list[str]]) -> set[str]:
    seen: set[str] = set()
    queue = deque(start)
    while queue:
        current = queue.popleft()
        if current in seen:
            continue
        seen.add(current)
        queue.extend(adj.get(current, []))
    return seen


def has_cycle(node_ids: Iterable[str], adj: dict[str, list[str]]) -> bool:
    indegree = dict.fromkeys(node_ids, 0)
    for targets in adj.values():
        for target in targets:
            if target in indegree:
                indegree[target] += 1
    queue = deque(node for node, degree in indegree.items() if degree == 0)
    visited = 0
    while queue:
        current = queue.popleft()
        visited += 1
        for target in adj.get(current, []):
            indegree[target] -= 1
            if indegree[target] == 0:
                queue.append(target)
    return visited != len(indegree)


def incoming_edges(edges: Iterable[Edge], include_loops: bool) -> dict[str, list[int]]:
    result: dict[str, list[int]] = defaultdict(list)
    for index, edge in enumerate(edges):
        if include_loops or not edge.loop:
            result[edge.target].append(index)
    return result
