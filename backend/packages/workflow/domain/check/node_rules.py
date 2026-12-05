from backend.packages.workflow.domain.derive import Derived, derive_ports
from backend.packages.workflow.domain.nodes import AgentNode, Node, ScheduleMethod, StartNode
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.values import check_value

CRON_FIELD_COUNT = 5


def _bad(node: Node, message: str, port: str | None = None) -> Problem:
    return Problem("settings_invalid", message, node=node.id, port=port)


def _start_problems(node: StartNode) -> list[Problem]:
    found: list[Problem] = []
    for port in node.settings.inputs:
        if port.default is not None:
            found += [_bad(node, m, port.name) for m in check_value(port.type, port.default)]
    method = node.settings.method
    if isinstance(method, ScheduleMethod):
        if len(method.cron.split()) != CRON_FIELD_COUNT:
            found.append(_bad(node, "The schedule needs a cron text with 5 fields."))
        for port in node.settings.inputs:
            if port.name in method.values:
                found += [
                    _bad(node, m, port.name)
                    for m in check_value(port.type, method.values[port.name])
                ]
            elif port.default is None:
                found.append(_bad(node, "A schedule needs a value for this input.", port.name))
    return found


def settings_problems(node: Node) -> list[Problem]:
    found: list[Problem] = []
    if isinstance(node, StartNode):
        found = _start_problems(node)
    if (
        isinstance(node, AgentNode)
        and node.settings.role == "decision"
        and not node.settings.output_fields
    ):
        msg = "The decision role needs output fields."
        found.append(Problem("decision_needs_outputs", msg, node=node.id))
    return found


def _ports_problems(node: Node, derived: Derived) -> list[Problem]:
    found: list[Problem] = []
    for label, saved, expected in (
        ("inputs", node.inputs, derived.inputs),
        ("outputs", node.outputs, derived.outputs),
    ):
        if saved != expected:
            msg = f"The saved {label} are out of date. Expected: {_names(expected)}."
            found.append(Problem("ports_out_of_date", msg, node=node.id))
    return found


def _names(ports: list[Port]) -> str:
    return ", ".join(p.name for p in ports) or "none"


def _fixed_problems(node: Node, derived: Derived) -> list[Problem]:
    found: list[Problem] = []
    by_name = {p.name: p for p in derived.inputs}
    for name, value in node.fixed.items():
        port = by_name.get(name)
        if port is None:
            found.append(Problem("bad_fixed_value", "This node has no such input.", node.id, name))
            continue
        found += [
            Problem("bad_fixed_value", m, node=node.id, port=name)
            for m in check_value(port.type, value)
        ]
    return found


def check_node(node: Node, resolver: Resolver) -> tuple[list[Problem], Derived | None]:
    found = settings_problems(node)
    derived = derive_ports(node, resolver)
    if isinstance(derived, Problem):
        return [*found, derived], None
    found += [_bad(node, c) for c in derived.conflicts]
    return [*found, *_ports_problems(node, derived), *_fixed_problems(node, derived)], derived
