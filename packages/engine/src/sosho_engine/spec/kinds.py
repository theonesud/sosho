import re
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Annotated, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    JsonValue,
    Tag,
    field_validator,
    model_validator,
)

IDENTIFIER = r"^[A-Za-z][A-Za-z0-9_-]{0,63}$"
ID_PATTERN = re.compile(IDENTIFIER)
SKILL_NAME = r"^[a-z0-9][a-z0-9-]{0,63}$"
SKILL_PATTERN = re.compile(SKILL_NAME)
CRON_FIELDS = 6
HumanAction = Literal["approve", "reject", "input", "edit"]
TriggerMode = Literal["manual", "cron", "webhook", "workflow_finished"]
OnStatus = Literal["succeeded", "failed", "any"]
NodeKind = Literal[
    "trigger",
    "llm",
    "agent",
    "skill",
    "tool",
    "router",
    "map",
    "join",
    "human",
    "subworkflow",
    "wait",
]
ThinkingLevel = Literal["off", "minimal", "low", "medium", "high", "xhigh", "max"]


class QueueName(StrEnum):
    CLOUD_IO = "cloud-io"
    HOST_BROWSER = "host-browser"
    HOST = "host"


class PiRole(StrEnum):
    MAIN = "main"
    SUBAGENT = "subagent"
    SUBAGENT_CODE = "subagent-code"
    LOCAL_UNCENSORED = "local-uncensored"
    CLOUD_UNCENSORED = "cloud-uncensored"


PI_ROLES = frozenset(role.value for role in PiRole)
DEFAULT_DIRECT_ROLES = ("decision",)


class QueueLimits(BaseModel):
    model_config = ConfigDict(frozen=True)

    global_concurrency: int
    worker_concurrency: int


DEFAULT_QUEUES: dict[QueueName, QueueLimits] = {
    QueueName.CLOUD_IO: QueueLimits(global_concurrency=8, worker_concurrency=8),
    QueueName.HOST_BROWSER: QueueLimits(global_concurrency=2, worker_concurrency=2),
    QueueName.HOST: QueueLimits(global_concurrency=4, worker_concurrency=4),
}

MAX_TIMEOUT_SECONDS = 3600.0
MAX_WAIT_SECONDS = 7 * 24 * 3600.0
MAX_HUMAN_SECONDS = 30 * 24 * 3600.0
MAX_MAP_ITEMS = 1000


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class RetryPolicy(Strict):
    max_attempts: int = Field(default=1, ge=1, le=10)
    interval_seconds: float = Field(default=1.0, ge=0.0, le=600.0)
    backoff_rate: float = Field(default=2.0, ge=1.0, le=10.0)


class NodeBase(Strict):
    id: str = Field(pattern=IDENTIFIER)
    name: str | None = None
    queue: QueueName | None = None
    retry: RetryPolicy = RetryPolicy()
    timeout_seconds: float | None = Field(default=None, gt=0.0, le=MAX_TIMEOUT_SECONDS)
    continue_on_error: bool = False

    @field_validator("queue", mode="before")
    @classmethod
    def _check_queue(cls, value: object) -> object:
        if value == "local-gpu":
            names = ", ".join(queue.value for queue in QueueName)
            raise ValueError(
                "queue local-gpu does not exist; an llm node runs on queue host, "
                f"and the valid queues are {names}"
            )
        return value


class TriggerBase(NodeBase):
    kind: Literal["trigger"] = "trigger"


class ManualTrigger(TriggerBase):
    mode: Literal["manual"] = "manual"


class WebhookTrigger(TriggerBase):
    mode: Literal["webhook"] = "webhook"


class CronTrigger(TriggerBase):
    mode: Literal["cron"] = "cron"
    cron: str
    cron_timezone: str | None = None

    @field_validator("cron")
    @classmethod
    def _check_cron(cls, value: str) -> str:
        if len(value.split()) != CRON_FIELDS:
            raise ValueError("a cron trigger needs a cron string with 6 fields")
        return value


class FinishedTrigger(TriggerBase):
    mode: Literal["workflow_finished"] = "workflow_finished"
    source_workflow_id: str = Field(min_length=1)
    on_status: OnStatus = "succeeded"


TriggerNode = ManualTrigger | WebhookTrigger | CronTrigger | FinishedTrigger


def _trigger_mode(value: Mapping[str, JsonValue] | TriggerNode) -> str:
    if isinstance(value, Mapping):
        mode = value.get("mode", "manual")
        return mode if isinstance(mode, str) else ""
    return value.mode


TriggerUnion = Annotated[
    Annotated[ManualTrigger, Tag("manual")]
    | Annotated[WebhookTrigger, Tag("webhook")]
    | Annotated[CronTrigger, Tag("cron")]
    | Annotated[FinishedTrigger, Tag("workflow_finished")],
    Discriminator(_trigger_mode),
]


class LlmNode(NodeBase):
    kind: Literal["llm"] = "llm"
    role: str
    prompt: str
    system: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    json_output: bool = False
    thinking: ThinkingLevel | None = None


class AgentNode(NodeBase):
    kind: Literal["agent"] = "agent"
    role: str
    prompt: str
    instructions: str | None = None
    skills: list[Annotated[str, Field(pattern=SKILL_NAME)]] = []
    max_turns: int = Field(default=20, ge=1, le=200)
    thinking: ThinkingLevel | None = None


class SkillNode(NodeBase):
    kind: Literal["skill"] = "skill"
    skill: str = Field(pattern=SKILL_NAME)
    task: str
    role: str
    max_turns: int = Field(default=20, ge=1, le=200)
    thinking: ThinkingLevel | None = None


class ToolNode(NodeBase):
    kind: Literal["tool"] = "tool"
    tool: str
    args: dict[str, JsonValue] = {}


class Condition(Strict):
    path: str
    op: Literal["eq", "ne", "gt", "gte", "lt", "lte", "in", "contains", "truthy", "exists"] = (
        "truthy"
    )
    value: JsonValue = None


class Branch(Strict):
    name: str = Field(pattern=IDENTIFIER)
    when: Condition


class RouterNode(NodeBase):
    kind: Literal["router"] = "router"
    branches: list[Branch] = Field(min_length=1)
    default: str | None = None


class MapNode(NodeBase):
    kind: Literal["map"] = "map"
    items: str
    workflow_id: str
    version: int = Field(ge=1)
    max_items: int = Field(default=100, ge=1, le=MAX_MAP_ITEMS)


class JoinNode(NodeBase):
    kind: Literal["join"] = "join"
    require_all: bool = False


class HumanNode(NodeBase):
    kind: Literal["human"] = "human"
    prompt: str
    actions: list[HumanAction] = Field(default=["approve", "reject"], min_length=1)
    wait_seconds: float = Field(default=86400.0, gt=0.0, le=MAX_HUMAN_SECONDS)
    default_action: HumanAction = "reject"
    default_value: JsonValue = None
    show: str | None = None

    @model_validator(mode="after")
    def _check_default(self) -> "HumanNode":
        if self.default_action not in self.actions:
            raise ValueError("default_action must be one of actions")
        return self


class SubworkflowNode(NodeBase):
    kind: Literal["subworkflow"] = "subworkflow"
    workflow_id: str
    version: int = Field(ge=1)
    input: dict[str, JsonValue] = {}


class WaitNode(NodeBase):
    kind: Literal["wait"] = "wait"
    seconds: float = Field(ge=0.0, le=MAX_WAIT_SECONDS)


Node = Annotated[
    TriggerUnion
    | LlmNode
    | AgentNode
    | SkillNode
    | ToolNode
    | RouterNode
    | MapNode
    | JoinNode
    | HumanNode
    | SubworkflowNode
    | WaitNode,
    Field(discriminator="kind"),
]


class Placement(StrEnum):
    INLINE = "inline"
    CHILD = "child"
    HOST = "host"
    BY_ROLE = "by_role"


@dataclass(frozen=True)
class KindRow:
    model: type[NodeBase]
    title: str
    description: str
    placement: Placement = Placement.INLINE
    queue: bool = False
    retry_allowed: bool = False
    timeout_allowed: bool = False


KIND_REGISTRY: dict[NodeKind, KindRow] = {
    "trigger": KindRow(
        TriggerBase, "Trigger", "Start a run. Modes: manual, cron, webhook, workflow_finished."
    ),
    "llm": KindRow(
        LlmNode,
        "LLM",
        "Send one prompt to a model role and return the text. "
        "Runs as a pi session without tools on the host worker. "
        "Roles in direct_roles call LiteLLM in the engine.",
        Placement.BY_ROLE,
        queue=True,
        retry_allowed=True,
        timeout_allowed=True,
    ),
    "agent": KindRow(
        AgentNode,
        "Agent",
        "Run a pi session on a model role with optional skills. Runs on the host worker.",
        Placement.HOST,
        queue=True,
        retry_allowed=True,
        timeout_allowed=True,
    ),
    "skill": KindRow(
        SkillNode,
        "Skill",
        "Run a pi session that uses one skill. Runs on the host worker.",
        Placement.HOST,
        queue=True,
        retry_allowed=True,
        timeout_allowed=True,
    ),
    "tool": KindRow(
        ToolNode,
        "Tool",
        "Call a registered Python tool.",
        queue=True,
        retry_allowed=True,
        timeout_allowed=True,
    ),
    "router": KindRow(
        RouterNode,
        "Router",
        "Choose one branch from conditions on earlier outputs.",
        retry_allowed=True,
    ),
    "map": KindRow(MapNode, "Map", "Run a child workflow for each item of a list."),
    "join": KindRow(
        JoinNode,
        "Join",
        "Wait for parallel branches and merge their outputs.",
        retry_allowed=True,
    ),
    "human": KindRow(
        HumanNode,
        "Human",
        "Wait for approve, reject, input, or edit from the owner.",
        Placement.CHILD,
    ),
    "subworkflow": KindRow(SubworkflowNode, "Subworkflow", "Run one child workflow version."),
    "wait": KindRow(
        WaitNode,
        "Wait",
        "Sleep for a fixed time. The sleep survives a restart.",
        Placement.CHILD,
    ),
}


def _kinds(flag: Callable[[KindRow], bool]) -> frozenset[NodeKind]:
    return frozenset(kind for kind, row in KIND_REGISTRY.items() if flag(row))


if set(KIND_REGISTRY) != set(get_args(NodeKind)):
    raise RuntimeError("KIND_REGISTRY must have one row for each NodeKind")

NODE_CLASSES: dict[NodeKind, type[NodeBase]] = {k: r.model for k, r in KIND_REGISTRY.items()}
KIND_INFO: dict[NodeKind, tuple[str, str]] = {
    kind: (row.title, row.description) for kind, row in KIND_REGISTRY.items()
}
QUEUE_KINDS = _kinds(lambda row: row.queue)
RETRY_KINDS = _kinds(lambda row: row.retry_allowed)
TIMEOUT_KINDS = _kinds(lambda row: row.timeout_allowed)
HostNode = AgentNode | SkillNode | LlmNode


def is_host_node(node: Node, direct_roles: Collection[str]) -> bool:
    placement = KIND_REGISTRY[node.kind].placement
    if placement is Placement.BY_ROLE and isinstance(node, LlmNode):
        return node.role not in direct_roles
    return placement is Placement.HOST


def runs_as_child(node: Node, direct_roles: Collection[str]) -> bool:
    row = KIND_REGISTRY[node.kind]
    queued = row.queue and node.queue is not None
    return row.placement is Placement.CHILD or queued or is_host_node(node, direct_roles)
