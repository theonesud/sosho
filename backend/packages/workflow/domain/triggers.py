import hashlib
from datetime import UTC, datetime

from croniter import croniter

from backend.packages.workflow.domain.nodes import (
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Workflow,
)
from backend.packages.workflow.domain.schedule import schedule_cron, zone_named
from backend.packages.workflow.domain.versions import VersionRecord
from backend.packages.workflow.domain.webhook import hook_path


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
            owners.setdefault(
                hook_path(record.workflow_id, node.settings.method), record.workflow_id
            )
    return owners


def hook_claims(latest: list[VersionRecord], path: str) -> list[VersionRecord]:
    found: list[VersionRecord] = []
    for record in latest:
        node = start_node(record.workflow)
        if (
            node
            and isinstance(node.settings.method, WebhookMethod)
            and hook_path(record.workflow_id, node.settings.method) == path
        ):
            found.append(record)
    return found


def minute_of(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(second=0, microsecond=0)


def is_due(method: ScheduleMethod, minute: datetime) -> bool:
    cron, name = schedule_cron(method)
    zone = zone_named(name)
    if zone is None:
        return False
    try:
        return croniter.match(cron, minute_of(minute).astimezone(zone))
    except ValueError:
        return False


def schedule_run_id(workflow_id: str, version: int, minute: datetime) -> str:
    text = f"{workflow_id}:{version}:{minute_of(minute).isoformat()}"
    return "sched-" + hashlib.sha256(text.encode()).hexdigest()[:32]


def due_schedules(latest: list[VersionRecord], minute: datetime) -> list[VersionRecord]:
    found: list[VersionRecord] = []
    for record in latest:
        node = start_node(record.workflow)
        method = node.settings.method if node else None
        if isinstance(method, ScheduleMethod) and is_due(method, minute):
            found.append(record)
    return found
