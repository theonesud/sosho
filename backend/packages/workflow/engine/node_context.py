from contextvars import ContextVar, Token
from dataclasses import dataclass
from datetime import datetime

from backend.database.workflow.records import Usage


@dataclass
class NodeContext:
    run_id: str
    node_id: str
    attempt: int
    started_at: datetime
    usage: Usage | None = None


_current: ContextVar[NodeContext | None] = ContextVar("workflow_node_context", default=None)


def install(context: NodeContext) -> Token[NodeContext | None]:
    return _current.set(context)


def reset(token: Token[NodeContext | None]) -> None:
    _current.reset(token)


def current() -> NodeContext | None:
    return _current.get()
