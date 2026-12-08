from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.derive import derive_ports
from backend.packages.workflow.domain.derived import Derived
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.nodes import Node
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.values import check_value


def settings_problems(node: Node, catalogs: Catalogs | None = None) -> list[Problem]:
    return KINDS[node.type].checks(node, catalogs)


def _bad(node: Node, message: str) -> Problem:
    return Problem("settings_invalid", message, node=node.id)


def _fixed_problems(node: Node, derived: Derived) -> list[Problem]:
    found: list[Problem] = []
    by_name = {p.name: p for p in derived.inputs}
    for name, value in node.fixed.items():
        port = by_name.get(name)
        if port is None:
            msg = "This node has no such input."
            found.append(Problem("bad_fixed_value", msg, node.id, name, field=("fixed", name)))
            continue
        found += [
            Problem("bad_fixed_value", m, node=node.id, port=name, field=("fixed", name))
            for m in check_value(port.type, value)
        ]
    return found


def check_node(
    node: Node, resolver: Resolver, catalogs: Catalogs | None = None
) -> tuple[list[Problem], Derived | None]:
    found = settings_problems(node, catalogs)
    derived = derive_ports(node, resolver)
    if isinstance(derived, Problem):
        return [*found, derived], None
    found += [_bad(node, c) for c in derived.conflicts]
    return [*found, *_fixed_problems(node, derived)], derived
