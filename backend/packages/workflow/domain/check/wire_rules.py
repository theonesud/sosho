from collections import Counter

from backend.packages.workflow.domain.derived import Derived, resolve_output
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.names import node_data_name, source_name
from backend.packages.workflow.domain.nodes import Wire, Workflow
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.sources import value_source
from backend.packages.workflow.domain.types import same_type


def _broken(wire: Wire, message: str) -> Problem:
    return Problem("broken_wire", message, wire=wire)


def wire_problems(workflow: Workflow, derived: dict[str, Derived]) -> list[Problem]:
    ids = {node.id for node in workflow.nodes}
    found: list[Problem] = []
    for wire in workflow.wires:
        found += [
            _broken(wire, f"The wire uses a node that does not exist: {node_id}.")
            for node_id in (wire.from_node, wire.to_node)
            if node_id not in ids
        ]
        source, target = derived.get(wire.from_node), derived.get(wire.to_node)
        if source is None or target is None:
            continue
        out_type = resolve_output(source.outputs, wire.from_port)
        in_port = next((p for p in target.inputs if p.name == wire.to_port), None)
        if out_type is None:
            found.append(_broken(wire, f"Output {wire.from_port} does not exist."))
        if in_port is None:
            found.append(_broken(wire, f"Input {wire.to_port} does not exist."))
        if out_type is not None and in_port is not None and not same_type(out_type, in_port.type):
            msg = f"The output type does not match the input type of {wire.to_port}."
            found.append(Problem("type_mismatch", msg, wire=wire))
    return found


def multiple_wire_problems(workflow: Workflow) -> list[Problem]:
    counts = Counter((w.to_node, w.to_port) for w in workflow.wires)
    return [
        Problem("multiple_wires", "An input accepts only one wire.", node=node, port=port)
        for (node, port), count in counts.items()
        if count > 1
    ]


def missing_input_problems(workflow: Workflow, derived: dict[str, Derived]) -> list[Problem]:
    wires = {(w.to_node, w.to_port): w for w in workflow.wires}
    found: list[Problem] = []
    for node in workflow.nodes:
        info = derived.get(node.id)
        for port in info.inputs if info else []:
            wire = wires.get((node.id, port.name))
            if value_source(port, wire, node.fixed) == "missing":
                msg = f"Input {port.name} needs a wire, a fixed value, or a default."
                found.append(
                    Problem("missing_input", msg, node=node.id, port=port.name, severity="missing")
                )
    return found


def wired_and_fixed_problems(workflow: Workflow) -> list[Problem]:
    wired = {(w.to_node, w.to_port) for w in workflow.wires}
    msg = "This input has a wire and a fixed value. Remove one."
    return [
        Problem("wired_and_fixed", msg, node=node.id, port=name)
        for node in workflow.nodes
        for name in node.fixed
        if (node.id, name) in wired
    ]


def cycle_problems(workflow: Workflow) -> list[Problem]:
    ids = {node.id for node in workflow.nodes}
    edges: dict[str, set[str]] = {i: set() for i in ids}
    for wire in workflow.wires:
        if wire.from_node in ids and wire.to_node in ids:
            edges[wire.from_node].add(wire.to_node)
    return [
        Problem("cycle", "This node is part of a cycle.", node=node_id)
        for node_id in sorted(ids)
        if _reaches(edges, node_id, node_id)
    ]


def _reaches(edges: dict[str, set[str]], start: str, goal: str) -> bool:
    seen: set[str] = set()
    stack = list(edges[start])
    while stack:
        current = stack.pop()
        if current == goal:
            return True
        if current not in seen:
            seen.add(current)
            stack.extend(edges[current])
    return False


def name_problems(workflow: Workflow) -> list[Problem]:
    seen: set[str] = set()
    found: list[Problem] = []
    for node in workflow.nodes:
        name = node_data_name(node)
        if name in seen:
            msg = f"Another node has the name {name}. Give each node its own name."
            found.append(Problem("duplicate_name", msg, node=node.id, field=("title",)))
        seen.add(name)
    return found


def renamed_wire_problems(workflow: Workflow) -> list[Problem]:
    open_nodes = {node.id for node in workflow.nodes if KINDS[node.type].open}
    found: list[Problem] = []
    for wire in workflow.wires:
        expected = source_name(wire.from_port)
        if wire.to_node in open_nodes and wire.to_port != expected:
            msg = f"A wire into this node cannot rename data. Use the name {expected}."
            found.append(
                Problem("renamed_wire", msg, node=wire.to_node, port=wire.to_port, wire=wire)
            )
    return found
