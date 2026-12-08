from typing import Annotated, Final, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from backend.packages.workflow.domain.ports import Loose, Port, unique_port_names
from backend.packages.workflow.domain.types import (
    IDENTIFIER,
    Frozen,
    NamedType,
    ValueType,
    ensure_unique_names,
)


class ManualMethod(Loose):
    kind: Literal["manual"] = "manual"


class WebhookMethod(Loose):
    kind: Literal["webhook"] = "webhook"
    path: str = Field(default="", pattern=rf"^$|{IDENTIFIER}")


ScheduleEvery = Literal["hour", "day", "weekday", "week", "cron"]


class ScheduleMethod(Loose):
    kind: Literal["schedule"] = "schedule"
    every: ScheduleEvery = "day"
    at: str = Field(default="09:00", pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    minute: int = Field(default=0, ge=0, le=59)
    weekday: int = Field(default=1, ge=0, le=6)
    cron: str = ""
    timezone: str = Field(default="UTC", min_length=1)


StartMethod = Annotated[ManualMethod | WebhookMethod | ScheduleMethod, Field(discriminator="kind")]


class StartSettings(Loose):
    inputs: list[Port] = Field(default_factory=list[Port])
    method: StartMethod = Field(default_factory=ManualMethod)

    @model_validator(mode="after")
    def _unique(self) -> Self:
        unique_port_names(self.inputs)
        return self


class EndSettings(Loose):
    pass


class AgentSettings(Loose):
    role: str = Field(min_length=1)
    system_prompt: str = ""
    user_prompt: str = ""
    skills: list[str] = Field(default_factory=list[str])
    tools: list[str] = Field(default_factory=list[str])
    output_fields: list[NamedType] = Field(default_factory=list[NamedType])

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ensure_unique_names([f.name for f in self.output_fields], "output field")
        return self


class FunctionSettings(Loose):
    item: str = Field(min_length=1)
    settings: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])


class HumanField(NamedType):
    type: ValueType
    prefill: str | None = Field(default=None, pattern=IDENTIFIER)


class HumanSettings(Loose):
    message: str = ""
    fields: list[HumanField] = Field(default_factory=list[HumanField])
    allow_reject: bool = False

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ensure_unique_names([f.name for f in self.fields], "form field")
        return self


class WorkflowSettings(Loose):
    workflow_id: str = Field(min_length=1)
    version: int = Field(ge=1)


NodeType = Literal["start", "end", "agent", "function", "human", "workflow"]


class NodeBase(Loose):
    id: str = Field(min_length=1)
    title: str = ""
    inputs: list[Port] = Field(default_factory=list[Port])
    outputs: list[Port] = Field(default_factory=list[Port])
    fixed: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])


class StartNode(NodeBase):
    type: Literal["start"] = "start"
    settings: StartSettings


class EndNode(NodeBase):
    type: Literal["end"] = "end"
    settings: EndSettings


class AgentNode(NodeBase):
    type: Literal["agent"] = "agent"
    settings: AgentSettings


class FunctionNode(NodeBase):
    type: Literal["function"] = "function"
    settings: FunctionSettings


class HumanNode(NodeBase):
    type: Literal["human"] = "human"
    settings: HumanSettings


class WorkflowNode(NodeBase):
    type: Literal["workflow"] = "workflow"
    settings: WorkflowSettings


Node = Annotated[
    StartNode | EndNode | AgentNode | FunctionNode | HumanNode | WorkflowNode,
    Field(discriminator="type"),
]


class Wire(Frozen):
    """An output port name may be a path such as `result.title`, for one object field."""

    from_node: str
    from_port: str
    to_node: str
    to_port: str


SCHEMA_VERSION: Final = 4


class Workflow(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, serialize_by_alias=True)

    schema_version: Literal[4] = Field(default=SCHEMA_VERSION, alias="schema")
    id: str = Field(min_length=1)
    nodes: list[Node] = Field(default_factory=list[Node])
    wires: list[Wire] = Field(default_factory=list[Wire])
