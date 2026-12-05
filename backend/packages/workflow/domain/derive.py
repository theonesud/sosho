import re
from collections.abc import Mapping
from dataclasses import dataclass, field

from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import (
    AgentNode,
    EndNode,
    FunctionNode,
    HumanNode,
    Node,
    StartNode,
    WorkflowNode,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.types import IDENTIFIER, TextType, ValueType

PLACEHOLDER = re.compile(r"\{(" + IDENTIFIER[1:-1] + r")\}")


@dataclass
class Derived:
    inputs: list[Port]
    outputs: list[Port]
    conflicts: list[str] = field(default_factory=list[str])


def placeholder_names(text: str) -> list[str]:
    return list(dict.fromkeys(PLACEHOLDER.findall(text)))


def _add_input(derived: Derived, name: str, value_type: ValueType) -> bool:
    for port in derived.inputs:
        if port.name == name:
            if port.type != value_type:
                derived.conflicts.append(f"input {name} is used with two different types")
            return False
    derived.inputs.append(Port(name=name, type=value_type))
    return True


def _from_texts(derived: Derived, texts: list[str], fixed: Mapping[str, JsonValue]) -> None:
    for text in texts:
        for name in placeholder_names(text):
            _add_input(derived, name, TextType())
    grew = True
    while grew:
        grew = False
        for port in list(derived.inputs):
            value = fixed.get(port.name)
            if isinstance(port.type, TextType) and isinstance(value, str):
                for name in placeholder_names(value):
                    grew = _add_input(derived, name, TextType()) or grew


def _base(node: Node, resolver: Resolver) -> tuple[Derived, list[str]] | Problem:
    match node:
        case StartNode(settings=s):
            return Derived([], [Port(name=p.name, type=p.type) for p in s.inputs]), []
        case EndNode(settings=s):
            return Derived([Port(name=o.name, type=o.type) for o in s.outputs], []), []
        case AgentNode(settings=s):
            outputs = [Port(name=f.name, type=f.type) for f in s.output_fields]
            outputs = outputs or [Port(name="answer", type=TextType())]
            return Derived([], outputs), [s.system_prompt, s.user_prompt]
        case HumanNode(settings=s):
            derived = Derived([], [Port(name=f.name, type=f.type) for f in s.fields])
            for f in s.fields:
                if f.prefill:
                    _add_input(derived, f.prefill, f.type)
            return derived, [s.message]
        case FunctionNode(settings=s):
            return _function_base(node, s.item, s.settings, resolver)
        case WorkflowNode(settings=s):
            return _workflow_base(node, s.workflow_id, s.version, resolver)


def _function_base(
    node: FunctionNode, item: str, settings: dict[str, JsonValue], resolver: Resolver
) -> tuple[Derived, list[str]] | Problem:
    sig = resolver.function(item, settings)
    if sig is None:
        return Problem("unknown_function", f"Library item {item} was not found.", node=node.id)
    return Derived(list(sig.inputs), list(sig.outputs), list(sig.problems)), []


def _workflow_base(
    node: WorkflowNode, workflow_id: str, version: int, resolver: Resolver
) -> tuple[Derived, list[str]] | Problem:
    sig = resolver.workflow(workflow_id, version)
    if sig is None:
        msg = f"Workflow {workflow_id} version {version} was not found."
        return Problem("unknown_workflow", msg, node=node.id)
    return Derived(list(sig.inputs), list(sig.outputs)), []


def derive_ports(node: Node, resolver: Resolver) -> Derived | Problem:
    base = _base(node, resolver)
    if isinstance(base, Problem):
        return base
    derived, texts = base
    _from_texts(derived, texts, node.fixed)
    return derived
