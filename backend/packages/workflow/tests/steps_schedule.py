from datetime import UTC, datetime

from pydantic import JsonValue
from workflow_support import make_resolver, make_workflow

from backend.packages.workflow.domain.check import check_workflow
from backend.packages.workflow.domain.cron import cron_problem
from backend.packages.workflow.domain.nodes import (
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Workflow,
)
from backend.packages.workflow.domain.schedule import schedule_cron
from backend.packages.workflow.domain.triggers import due_schedules, hook_claims, hook_owners
from backend.packages.workflow.domain.upgrade import upgrade
from backend.packages.workflow.domain.versions import VersionRecord

NOW = datetime(2026, 12, 4, tzinfo=UTC)


def _start(workflow: Workflow) -> StartNode:
    return next(n for n in workflow.nodes if isinstance(n, StartNode))


def _record(workflow_id: str, method: ScheduleMethod | WebhookMethod) -> VersionRecord:
    workflow = make_workflow(workflow_id)
    _start(workflow).settings.method = method
    return VersionRecord(workflow_id=workflow_id, version=1, workflow=workflow, created_at=NOW)


def step_a_schedule_structure_becomes_a_cron_text_and_a_time_zone() -> None:
    zone = "Asia/Kolkata"
    cases = [
        (ScheduleMethod(every="hour", minute=15, timezone=zone), "15 * * * *"),
        (ScheduleMethod(every="day", at="09:05", timezone=zone), "5 9 * * *"),
        (ScheduleMethod(every="weekday", at="18:00", timezone=zone), "0 18 * * 1-5"),
        (ScheduleMethod(every="week", at="07:30", weekday=0, timezone=zone), "30 7 * * 0"),
        (ScheduleMethod(every="cron", cron=" */10 * * * * ", timezone=zone), "*/10 * * * *"),
    ]
    for method, text in cases:
        assert schedule_cron(method) == (text, zone)
    assert schedule_cron(ScheduleMethod()) == ("0 9 * * *", "UTC")


def step_a_schedule_is_due_in_its_own_time_zone() -> None:
    kolkata = _record("kolkata", ScheduleMethod(every="day", at="09:00", timezone="Asia/Kolkata"))
    utc = _record("utc", ScheduleMethod(every="day", at="09:00"))
    nowhere = _record("nowhere", ScheduleMethod(every="day", timezone="Mars/Base"))
    latest = [kolkata, utc, nowhere]
    local_nine = datetime(2026, 12, 4, 3, 30, 40, tzinfo=UTC)
    assert [r.workflow_id for r in due_schedules(latest, local_nine)] == ["kolkata"]
    utc_nine = datetime(2026, 12, 4, 9, 0, tzinfo=UTC)
    assert [r.workflow_id for r in due_schedules(latest, utc_nine)] == ["utc"]
    summer = datetime(2026, 7, 4, 13, 0, tzinfo=UTC)
    york = _record("york", ScheduleMethod(every="day", at="09:00", timezone="America/New_York"))
    assert [r.workflow_id for r in due_schedules([york], summer)] == ["york"]
    assert due_schedules([york], datetime(2026, 12, 4, 13, 0, tzinfo=UTC)) == []
    assert due_schedules([york], datetime(2026, 12, 4, 14, 0, tzinfo=UTC)) == [york]


def step_croniter_validates_the_cron_text() -> None:
    for text in ("*/15 9-17 1,15 jan-jun mon-fri", "0 0 * * 7", "5 4 * * sun"):
        assert cron_problem(text) is None
    for text in ("*/0 * * * *", "* * 0 * *", "* * * 13 *", "a * * * *"):
        assert cron_problem(text) is not None, text
    assert cron_problem("0 30 4 * * *") == "The schedule needs a cron text with 5 fields."
    assert cron_problem("") == "The schedule needs a cron text with 5 fields."
    workflow = make_workflow("cron")
    start = _start(workflow)
    start.settings.inputs[0].default = "x"
    start.settings.method = ScheduleMethod(every="cron", cron="61 25 * * *")
    found = check_workflow(workflow, make_resolver()).problems
    assert [(p.code, p.field) for p in found] == [
        ("settings_invalid", ("settings", "method", "cron"))
    ]
    start.settings.method = ScheduleMethod(every="day", timezone="Mars/Base")
    found = check_workflow(workflow, make_resolver()).problems
    assert [(p.code, p.field) for p in found] == [
        ("settings_invalid", ("settings", "method", "timezone"))
    ]


def step_a_scheduled_workflow_needs_a_default_for_each_start_input() -> None:
    workflow = make_workflow("timed")
    start = _start(workflow)
    start.settings.method = ScheduleMethod(every="hour", minute=5)
    (missing,) = check_workflow(workflow, make_resolver()).problems
    assert (missing.code, missing.severity, missing.node, missing.port) == (
        "missing_input",
        "missing",
        "start",
        "topic",
    )
    assert missing.field == ("settings", "inputs", 0, "default")
    assert missing.message == "A scheduled workflow needs a default for this input."
    start.settings.inputs[0].default = "dawn"
    assert check_workflow(workflow, make_resolver()).problems == []
    start.settings.inputs[0].default = None
    start.settings.method = WebhookMethod()
    assert check_workflow(workflow, make_resolver()).problems == []


def step_upgrade_turns_a_schema_three_schedule_into_a_structure_with_defaults() -> None:
    topic: dict[str, JsonValue] = {"name": "topic", "type": {"kind": "text"}}
    kept: dict[str, JsonValue] = {"name": "tone", "type": {"kind": "text"}, "default": "dry"}
    method: dict[str, JsonValue] = {
        "kind": "schedule",
        "cron": "30 4 * * *",
        "values": {"topic": "dawn", "tone": "x"},
    }
    old: dict[str, JsonValue] = {
        "schema": 3,
        "id": "w",
        "nodes": [
            {
                "id": "start",
                "type": "start",
                "settings": {"inputs": [topic, kept], "method": method},
            }
        ],
        "wires": [],
    }
    new = upgrade(old)
    assert new == {
        "schema": 4,
        "id": "w",
        "nodes": [
            {
                "id": "start",
                "type": "start",
                "settings": {
                    "inputs": [{**topic, "default": "dawn"}, kept],
                    "method": {
                        "kind": "schedule",
                        "every": "cron",
                        "cron": "30 4 * * *",
                        "timezone": "UTC",
                    },
                },
            }
        ],
        "wires": [],
    }
    assert upgrade(new) == new
    hook: dict[str, JsonValue] = {"kind": "webhook", "path": "incoming"}
    other: dict[str, JsonValue] = {
        "schema": 3,
        "id": "h",
        "nodes": [{"id": "start", "type": "start", "settings": {"method": hook}}],
    }
    assert upgrade(other) == {**other, "schema": 4}


def step_a_webhook_without_a_path_uses_the_workflow_id_and_conflicts_on_it() -> None:
    plain = _record("plain", WebhookMethod())
    named = _record("named", WebhookMethod(path="incoming"))
    latest = [plain, named]
    assert hook_owners(latest) == {"plain": "plain", "incoming": "named"}
    assert hook_owners(latest, exclude="plain") == {"incoming": "named"}
    assert hook_claims(latest, "plain") == [plain]
    assert hook_claims(latest, "named") == []
    taken = hook_owners(latest, exclude="rival")
    rival = make_workflow("plain")
    _start(rival).settings.method = WebhookMethod()
    found = check_workflow(rival, make_resolver(), {"plain": "other"}).problems
    assert [(p.code, p.field) for p in found] == [
        ("webhook_conflict", ("settings", "method", "path"))
    ]
    _start(rival).settings.method = WebhookMethod(path="incoming")
    found = check_workflow(rival, make_resolver(), taken).problems
    assert [p.code for p in found] == ["webhook_conflict"]
    assert check_workflow(rival, make_resolver(), {"plain": "other"}).problems == []
