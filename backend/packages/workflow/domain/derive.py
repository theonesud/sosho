import re
from collections import defaultdict

from backend.packages.workflow.domain.derived import Derived, Feed, add_input, resolve_output
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.names import is_identifier
from backend.packages.workflow.domain.nodes import Node, Wire, Workflow
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import (
    Resolver,
    WorkflowSignature,
    workflow_signature,
)
from backend.packages.workflow.domain.types import IDENTIFIER, TextType

PLACEHOLDER = re.compile(r"\{(" + IDENTIFIER[1:-1] + r")\}")

__all__ = ["Derived", "derive_ports", "derive_workflow", "placeholder_names", "signature_of"]


def placeholder_names(text: str) -> list[str]:
    return list(dict.fromkeys(PLACEHOLDER.findall(text)))


def _from_texts(derived: Derived, texts: list[str], node: Node, wired: set[str]) -> None:
    def add(name: str) -> bool:
        return name not in wired and add_input(derived, name, TextType())

    for text in texts:
        for name in placeholder_names(text):
            add(name)
    grew = True
    while grew:
        grew = False
        for port in list(derived.inputs):
            value = node.fixed.get(port.name)
            if isinstance(port.type, TextType) and isinstance(value, str):
                for name in placeholder_names(value):
                    grew = add(name) or grew


def derive_ports(
    node: Node, resolver: Resolver, feeds: list[Feed] | None = None
) -> Derived | Problem:
    found = feeds or []
    base = KINDS[node.type].ports(node, resolver, found)
    if isinstance(base, Problem):
        return base
    derived, texts = base
    wired = {feed.name for feed in found} if KINDS[node.type].open else set[str]()
    _from_texts(derived, texts, node, wired)
    return derived


def _order(workflow: Workflow) -> list[Node]:
    by_id: dict[str, Node] = {}
    for node in workflow.nodes:
        by_id.setdefault(node.id, node)
    waiting = dict.fromkeys(by_id, 0)
    after: dict[str, list[str]] = defaultdict(list)
    for wire in workflow.wires:
        if wire.from_node in by_id and wire.to_node in by_id and wire.from_node != wire.to_node:
            waiting[wire.to_node] += 1
            after[wire.from_node].append(wire.to_node)
    ready = [node_id for node_id, count in waiting.items() if count == 0]
    ordered: list[str] = []
    while ready:
        current = ready.pop(0)
        ordered.append(current)
        for next_id in after[current]:
            waiting[next_id] -= 1
            if waiting[next_id] == 0:
                ready.append(next_id)
    ordered += [node_id for node_id in by_id if node_id not in ordered]
    return [by_id[node_id] for node_id in ordered]


def _feeds(wires: list[Wire], results: dict[str, Derived | Problem]) -> list[Feed]:
    feeds: list[Feed] = []
    for wire in wires:
        source = results.get(wire.from_node)
        if not isinstance(source, Derived) or not is_identifier(wire.to_port):
            continue
        found = resolve_output(source.outputs, wire.from_port)
        if found is not None:
            feeds.append(Feed(wire, found))
    return feeds


def derive_workflow(workflow: Workflow, resolver: Resolver) -> dict[str, Derived | Problem]:
    incoming: dict[str, list[Wire]] = defaultdict(list)
    for wire in workflow.wires:
        incoming[wire.to_node].append(wire)
    results: dict[str, Derived | Problem] = {}
    for node in _order(workflow):
        feeds = _feeds(incoming[node.id], results)
        derived = derive_ports(node, resolver, feeds)
        results.setdefault(node.id, derived)
    return results


def signature_of(workflow: Workflow, resolver: Resolver) -> WorkflowSignature:
    derived = {
        node_id: found
        for node_id, found in derive_workflow(workflow, resolver).items()
        if isinstance(found, Derived)
    }
    return workflow_signature(workflow, derived)
