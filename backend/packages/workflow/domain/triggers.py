import hashlib
from datetime import UTC, datetime

from croniter import croniter

from backend.packages.workflow.domain.nodes import (
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Workflow,
)
from backend.packages.workflow.domain.versions import VersionRecord


def start_node(workflow: Workflow) -> StartNode | None:
    return next((node for node in workflow.nodes if isinstance(node, StartNode)), None)


def hook_owners(latest: list[VersionRecord], exclude: str | None = None) -> dict[str, str]:
    owners: dict[str, str] = {}
    for record in latest:
        node = start_node(record.workflow)
        if (
            node
            and isinstance(node.settings.method, WebhookMethod)
            and record.workflow_id != exclude
        ):
            owners.setdefault(node.settings.method.path, record.workflow_id)
    return owners


def hook_claims(latest: list[VersionRecord], path: str) -> list[VersionRecord]:
    found: list[VersionRecord] = []
    for record in latest:
        node = start_node(record.workflow)
        if (
            node
            and isinstance(node.settings.method, WebhookMethod)
            and node.settings.method.path == path
        ):
            found.append(record)
    return found


def minute_of(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(second=0, microsecond=0)


def is_due(cron: str, minute: datetime) -> bool:
    try:
        return croniter.match(cron, minute_of(minute))
    except ValueError:
        return False


def schedule_run_id(workflow_id: str, version: int, minute: datetime) -> str:
    text = f"{workflow_id}:{version}:{minute_of(minute).isoformat()}"
    return "sched-" + hashlib.sha256(text.encode()).hexdigest()[:32]


def due_schedules(
    latest: list[VersionRecord], minute: datetime
) -> list[tuple[VersionRecord, ScheduleMethod]]:
    found: list[tuple[VersionRecord, ScheduleMethod]] = []
    for record in latest:
        node = start_node(record.workflow)
        method = node.settings.method if node else None
        if isinstance(method, ScheduleMethod) and is_due(method.cron, minute):
            found.append((record, method))
    return found
