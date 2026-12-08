from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

RunStatus = Literal["running", "done", "failed", "stopped", "cancelled"]
NodeStatus = Literal["done", "failed", "not_run", "stopped"]
EventKind = Literal["run_status", "node_status", "agent_step", "agent_text"]
EventStatus = Literal["waiting", "running", "done", "failed", "not_run", "stopped", "cancelled"]


class StopReason(StrEnum):
    UPSTREAM_NOT_DONE = "upstream_not_done"
    PERSON_CANCELLED = "person_cancelled"
    PERSON_REJECTED = "person_rejected"
    RUN_STOPPING = "run_stopping"


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Usage(Record):
    input_tokens: int = Field(default=0, ge=0)
    output_tokens: int = Field(default=0, ge=0)
    total_tokens: int = Field(default=0, ge=0)
    cost: float | None = None


StopCode = Literal["completed", "failed", "rejected", "cancelled", "stopped"]


class RunStop(Record):
    code: StopCode
    error: str | None = None


class RunTokens(Record):
    total: Usage = Field(default_factory=Usage)
    nodes: dict[str, Usage] = Field(default_factory=dict[str, Usage])


class NodeRunRecord(Record):
    id: str
    run_id: str
    node_id: str
    attempt: int = Field(ge=1)
    status: NodeStatus
    inputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    error: str | None = None
    reason: StopReason | None = None
    usage: Usage | None = None
    sub_run_id: str | None = None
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
    parent_run_id: str | None = None
    parent_node_id: str | None = None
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
    sub_run_id: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None


RequestStatus = Literal["pending", "replied", "rejected", "cancelled"]


class RequestField(Record):
    name: str
    type: JsonValue
    value: JsonValue | None = None


class HumanRequest(Record):
    id: str
    workflow_id: str
    dbos_id: str
    run_id: str
    node_id: str
    attempt: int = Field(ge=1)
    message: str
    fields: list[RequestField] = Field(default_factory=list[RequestField])
    status: RequestStatus = "pending"
    values: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    created_at: datetime
    answered_at: datetime | None = None


class RunDetail(Record):
    run: RunRecord
    dbos_status: str | None = None
    node_runs: list[NodeRunRecord]
    history: list[NodeRunRecord] = Field(default_factory=list[NodeRunRecord])
    outputs: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])
    failed_node: str | None = None
    stop_reason: RunStop | None = None
    tokens: RunTokens = Field(default_factory=RunTokens)
    workflow: JsonValue = None
