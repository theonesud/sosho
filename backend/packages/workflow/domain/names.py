import re

from backend.packages.workflow.domain.nodes import Node
from backend.packages.workflow.domain.types import IDENTIFIER

NAME_LIMIT = 64
NON_NAME = re.compile(r"[^a-z0-9]+")
LEADING_LETTER = "n"
DEFAULT_NAME = "node"


def data_name(title: str, node_type: str) -> str:
    name = NON_NAME.sub("_", title.lower()).strip("_")
    name = name or NON_NAME.sub("_", node_type.lower()).strip("_") or DEFAULT_NAME
    if not name[0].isalpha():
        name = LEADING_LETTER + name
    return name[:NAME_LIMIT].rstrip("_")


def node_data_name(node: Node) -> str:
    return data_name(node.title, node.type)


def source_name(from_port: str) -> str:
    return from_port.rsplit(".", 1)[-1]


def is_identifier(name: str) -> bool:
    return re.fullmatch(IDENTIFIER, name) is not None
