from dataclasses import dataclass, field
from typing import Literal

from backend.packages.workflow.domain.nodes import Wire

ProblemCode = Literal[
    "settings_invalid",
    "unknown_function",
    "unknown_workflow",
    "broken_wire",
    "type_mismatch",
    "multiple_wires",
    "cycle",
    "missing_input",
    "bad_fixed_value",
    "wired_and_fixed",
    "start_count",
    "end_count",
    "workflow_cycle",
    "decision_needs_outputs",
    "duplicate_node",
    "webhook_conflict",
    "duplicate_name",
    "renamed_wire",
]


@dataclass(frozen=True)
class Problem:
    code: ProblemCode
    message: str
    node: str | None = None
    port: str | None = None
    wire: Wire | None = None
    field: tuple[str | int, ...] | None = None
    severity: Literal["error", "missing"] = "error"


@dataclass(frozen=True)
class InputProblem:
    port: str
    message: str


@dataclass(frozen=True)
class Refusal:
    reason: str
    problems: list[Problem] = field(default_factory=list[Problem])
    inputs: list[InputProblem] = field(default_factory=list[InputProblem])
