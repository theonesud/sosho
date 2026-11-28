import re
from collections.abc import Collection
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator, model_validator


@dataclass(frozen=True)
class Issue:
    code: str
    message: str
    node: str | None = None


IDENTIFIER = r"^[A-Za-z][A-Za-z0-9_-]{0,63}$"
ID_PATTERN = re.compile(IDENTIFIER)
SKILL_NAME = r"^[a-z0-9][a-z0-9-]{0,63}$"
QueueName = Literal["cloud-io", "host-browser", "host"]
QUEUE_NAMES = ("cloud-io", "host-browser", "host")
HumanAction = Literal["approve", "reject", "input", "edit"]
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
            raise ValueError(
                "queue local-gpu does not exist; an llm node runs on queue host, "
                f"and the valid queues are {', '.join(QUEUE_NAMES)}"
            )
        return value


class TriggerNode(NodeBase):
    kind: Literal["trigger"] = "trigger"
    mode: Literal["manual", "cron", "webhook", "workflow_finished"] = "manual"
    cron: str | None = None
    cron_timezone: str | None = None
    source_workflow_id: str | None = None
    on_status: Literal["succeeded", "failed", "any"] = "succeeded"

    @model_validator(mode="after")
    def _check_mode(self) -> "TriggerNode":
        if self.mode == "cron" and len(self.cron.split() if self.cron else []) != 6:
            raise ValueError("a cron trigger needs a cron string with 6 fields")
        if self.mode == "workflow_finished" and not self.source_workflow_id:
            raise ValueError("a workflow_finished trigger needs source_workflow_id")
        return self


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
    TriggerNode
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

NODE_CLASSES: dict[str, type[NodeBase]] = {
    "trigger": TriggerNode,
    "llm": LlmNode,
    "agent": AgentNode,
    "skill": SkillNode,
    "tool": ToolNode,
    "router": RouterNode,
    "map": MapNode,
    "join": JoinNode,
    "human": HumanNode,
    "subworkflow": SubworkflowNode,
    "wait": WaitNode,
}


DEFAULT_DIRECT_ROLES = ("decision",)
HostNode = AgentNode | SkillNode | LlmNode


def is_host_node(node: Node, direct_roles: Collection[str]) -> bool:
    if isinstance(node, LlmNode):
        return node.role not in direct_roles
    return isinstance(node, (AgentNode, SkillNode))


MAX_LOOP_ITERATIONS = 50
MAX_NODES = 500


class Edge(Strict):
    source: str
    target: str
    when: str | None = None
    loop: bool = False
    max_iterations: int | None = Field(default=None, ge=1, le=MAX_LOOP_ITERATIONS)
    on_limit: Literal["exit", "fail"] = "exit"


class Policy(Strict):
    allowed_kinds: list[NodeKind] | None = None
    allowed_tools: list[str] | None = None
    allowed_skills: list[str] | None = None
    max_steps: int = Field(default=200, ge=1, le=10000)
    max_run_seconds: int = Field(default=3600, ge=1, le=7 * 24 * 3600)
    max_llm_calls: int = Field(default=50, ge=0, le=10000)
    max_depth: int = Field(default=3, ge=0, le=8)


class WorkflowDraft(Strict):
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None
    nodes: list[Node] = Field(max_length=MAX_NODES)
    edges: list[Edge] = Field(default=[])
    entry: str
    policy: Policy = Policy()


class Workflow(WorkflowDraft):
    id: str = Field(pattern=IDENTIFIER)
    version: int = Field(ge=1)

    def node_map(self) -> dict[str, Node]:
        return {node.id: node for node in self.nodes}


def is_valid_workflow_id(value: str) -> bool:
    return ID_PATTERN.match(value) is not None


def draft_to_workflow(draft: WorkflowDraft, workflow_id: str, version: int) -> Workflow:
    return Workflow(id=workflow_id, version=version, **dict(draft))


def workflow_json(spec: Workflow) -> dict[str, JsonValue]:
    return spec.model_dump(mode="json")
