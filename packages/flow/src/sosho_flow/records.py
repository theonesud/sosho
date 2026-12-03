from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from sosho_flow.problems import Problem

RunStatus = Literal["running", "done", "failed"]
NodeStatus = Literal["done", "failed", "not_run"]
EventKind = Literal["run_status", "node_status", "agent_step", "agent_text"]
EventStatus = Literal["running", "done", "failed", "not_run"]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Usage(Record):
    input_tokens: int = Field(default=0, ge=0)
    output_tokens: int = Field(default=0, ge=0)
    total_tokens: int = Field(default=0, ge=0)
    cost: float | None = None


class NodeRunRecord(Record):
    id: str
    run_id: str
    node_id: str
    attempt: int = Field(ge=1)
    status: NodeStatus
    inputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    error: str | None = None
    usage: Usage | None = None
    started_at: datetime
    finished_at: datetime


class RunRecord(Record):
    id: str
    workflow_id: str
    version: int
    status: RunStatus
    inputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    error: str | None = None
    failed_node: str | None = None
    started_at: datetime
    finished_at: datetime | None = None


class RunSummary(Record):
    status: RunStatus
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    error: str | None = None
    failed_node: str | None = None


class EventRecord(Record):
    seq: int
    run_id: str
    node_id: str | None = None
    attempt: int | None = None
    kind: EventKind
    status: EventStatus
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    error: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None


class RunDetail(Record):
    run: RunRecord
    node_runs: list[NodeRunRecord]


@dataclass(frozen=True)
class InputProblem:
    port: str
    message: str


@dataclass(frozen=True)
class Refusal:
    reason: str
    problems: list[Problem] = field(default_factory=list[Problem])
    inputs: list[InputProblem] = field(default_factory=list[InputProblem])
