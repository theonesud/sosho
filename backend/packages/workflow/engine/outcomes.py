from backend.common.clock import utc_now
from backend.database.workflow.records import NodeRunRecord, StopReason
from backend.packages.workflow.domain.nodes import Node
from backend.packages.workflow.domain.problems import InputProblem
from backend.packages.workflow.engine.ids import node_run_id

STOPPED = "stopped by person"
CANCELLED = "Run stopped by person"
REJECTED = "Rejected by person"
RUN_CANCELLED = "Run cancelled by person"


def problem_text(node: Node, kind: str, problems: list[InputProblem]) -> str:
    details = "; ".join(p.message for p in problems)
    return f"Node {node.id}: {kind} value is wrong. {details}"


def not_run(
    run_id: str,
    node_id: str,
    reason: StopReason,
    error: str,
    sub_run_id: str | None = None,
) -> NodeRunRecord:
    now = utc_now()
    return NodeRunRecord(
        id=node_run_id(run_id, node_id, 1),
        run_id=run_id,
        node_id=node_id,
        attempt=1,
        status="not_run",
        inputs={},
        error=error,
        reason=reason,
        sub_run_id=sub_run_id,
        started_at=now,
        finished_at=now,
    )


def skipped(run_id: str, node_id: str, cause: str) -> NodeRunRecord:
    text = f"Node {node_id} did not run because node {cause} did not finish."
    return not_run(run_id, node_id, StopReason.UPSTREAM_NOT_DONE, text)


def is_stop(record: NodeRunRecord) -> bool:
    return record.status == "stopped" or record.reason == StopReason.RUN_STOPPING
