import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from sosho_engine.errors import BadRequestError
from sosho_engine.spec.catalog import JsonDict
from sosho_engine.spec.kinds import IDENTIFIER


class RunStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    WAITING = "waiting"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


DBOS_TO_RUN: dict[str, RunStatus] = {
    "ENQUEUED": RunStatus.PENDING,
    "DELAYED": RunStatus.PENDING,
    "PENDING": RunStatus.RUNNING,
    "SUCCESS": RunStatus.SUCCEEDED,
    "ERROR": RunStatus.FAILED,
    "CANCELLED": RunStatus.CANCELLED,
    "MAX_RECOVERY_ATTEMPTS_EXCEEDED": RunStatus.FAILED,
}
ACTIVE_STATUSES = frozenset(
    raw for raw, name in DBOS_TO_RUN.items() if name in (RunStatus.PENDING, RunStatus.RUNNING)
)


def attempt_of(recovery_attempts: int | None) -> int:
    return max((recovery_attempts or 1) - 1, 0)


class UnknownDbosStatusError(ValueError):
    pass


def engine_status(dbos_status: str, waiting: bool = False) -> RunStatus:
    name = DBOS_TO_RUN.get(dbos_status)
    if name is None:
        raise UnknownDbosStatusError(f"DBOS status {dbos_status} has no run status")
    return RunStatus.WAITING if waiting and name is RunStatus.RUNNING else name


def dbos_statuses(name: RunStatus) -> list[str]:
    target = RunStatus.RUNNING if name is RunStatus.WAITING else name
    return [raw for raw, mapped in DBOS_TO_RUN.items() if mapped is target]


@dataclass(frozen=True)
class NodeChild:
    run_id: str
    node_id: str
    execution: int
    item: int | None = None


@dataclass(frozen=True)
class FollowUpChild:
    run_id: str
    index: int


NODE_CHILD = re.compile(
    rf"^(?P<run>.+):n:(?P<node>{IDENTIFIER[1:-1]}):(?P<execution>\d+)(?::(?P<item>\d+))?$"
)
FOLLOW_UP_CHILD = re.compile(r"^(?P<run>.+):f:(?P<index>\d+)$")


class ChildId:
    @staticmethod
    def build(child: NodeChild | FollowUpChild) -> str:
        if isinstance(child, FollowUpChild):
            return f"{child.run_id}:f:{child.index}"
        base = f"{child.run_id}:n:{child.node_id}:{child.execution}"
        return base if child.item is None else f"{base}:{child.item}"

    @staticmethod
    def parse(text: str) -> NodeChild | FollowUpChild | None:
        node = NODE_CHILD.match(text)
        if node is not None:
            item = node.group("item")
            return NodeChild(
                node.group("run"),
                node.group("node"),
                int(node.group("execution")),
                None if item is None else int(item),
            )
        follow = FOLLOW_UP_CHILD.match(text)
        if follow is not None:
            return FollowUpChild(follow.group("run"), int(follow.group("index")))
        return None


class Frozen(BaseModel):
    model_config = ConfigDict(frozen=True)


class Succeeded(Frozen):
    type: Literal["succeeded"] = "succeeded"
    output: JsonDict
    llm_calls: int = 0


class Failed(Frozen):
    type: Literal["failed"] = "failed"
    error: str
    charge: int = 0


class Waiting(Frozen):
    type: Literal["waiting"] = "waiting"
    child_id: str


NodeOutcome = Annotated[Succeeded | Failed | Waiting, Field(discriminator="type")]


class EventBase(Frozen):
    attempt: int = Field(ge=0)
    seq: int = Field(ge=1)


class RunStarted(EventBase):
    type: Literal["run_started"] = "run_started"
    workflow_id: str
    version: int


class NodeStarted(EventBase):
    type: Literal["node_started"] = "node_started"
    node: str


class NodeFinished(EventBase):
    type: Literal["node_finished"] = "node_finished"
    node: str
    output: JsonValue


class NodeFailed(EventBase):
    type: Literal["node_failed"] = "node_failed"
    node: str
    error: str


class RunFinished(EventBase):
    type: Literal["run_finished"] = "run_finished"
    status: RunStatus


RunEvent = Annotated[
    RunStarted | NodeStarted | NodeFinished | NodeFailed | RunFinished,
    Field(discriminator="type"),
]


EventKey = tuple[int, int]
EVENT_ID = re.compile(r"(\d+):(\d+)")


def event_id(event: RunEvent) -> str:
    return f"{event.attempt}:{event.seq}"


def parse_event_id(raw: str | None) -> EventKey:
    if raw is None:
        return (0, 0)
    found = EVENT_ID.fullmatch(raw)
    if found is None:
        raise BadRequestError(f"Last-Event-ID {raw!r} is not <attempt>:<seq>")
    return (int(found[1]), int(found[2]))


def is_after(event: RunEvent, last: EventKey) -> bool:
    return (event.attempt, event.seq) > last


class NodeStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    DONE = "done"
    SKIPPED = "skipped"


class NodeProgress(Frozen):
    status: NodeStatus
    attempt: int = Field(ge=0)


class ProgressSnapshot(Frozen):
    status: RunStatus
    nodes: dict[str, NodeProgress]
    steps: int = 0
    llm_calls: int = 0
    waiting: dict[str, str] = {}
