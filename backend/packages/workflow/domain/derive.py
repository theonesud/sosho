import re

from backend.packages.workflow.domain.derived import Derived, add_input
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.nodes import Node
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.types import IDENTIFIER, TextType

PLACEHOLDER = re.compile(r"\{(" + IDENTIFIER[1:-1] + r")\}")

__all__ = ["Derived", "derive_ports", "placeholder_names"]


def placeholder_names(text: str) -> list[str]:
    return list(dict.fromkeys(PLACEHOLDER.findall(text)))


def _from_texts(derived: Derived, texts: list[str], node: Node) -> None:
    for text in texts:
        for name in placeholder_names(text):
            add_input(derived, name, TextType())
    grew = True
    while grew:
        grew = False
        for port in list(derived.inputs):
            value = node.fixed.get(port.name)
            if isinstance(port.type, TextType) and isinstance(value, str):
                for name in placeholder_names(value):
                    grew = add_input(derived, name, TextType()) or grew


def derive_ports(node: Node, resolver: Resolver) -> Derived | Problem:
    base = KINDS[node.type].ports(node, resolver)
    if isinstance(base, Problem):
        return base
    derived, texts = base
    _from_texts(derived, texts, node)
    return derived
