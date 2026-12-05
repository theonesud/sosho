from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from sosho_flow.settings import (
    AgentSettings,
    EndSettings,
    FunctionSettings,
    HumanSettings,
    Loose,
    Port,
    StartSettings,
    WorkflowSettings,
)
from sosho_flow.value_types import Frozen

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


class Workflow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    nodes: list[Node] = Field(default_factory=list[Node])
    wires: list[Wire] = Field(default_factory=list[Wire])
