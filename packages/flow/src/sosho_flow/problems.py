from dataclasses import dataclass
from typing import Literal

from sosho_flow.model import Wire

ProblemCode = Literal[
    "settings_invalid",
    "unknown_function",
    "unknown_workflow",
    "ports_out_of_date",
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
]


@dataclass(frozen=True)
class Problem:
    code: ProblemCode
    message: str
    node: str | None = None
    port: str | None = None
    wire: Wire | None = None
