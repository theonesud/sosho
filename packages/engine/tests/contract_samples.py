from pydantic import BaseModel
from sosho_engine.api.app import Health
from sosho_engine.api.routes import RunRef, ValidateResponse
from sosho_engine.api.triggers import (
    FollowerState,
    ScheduleInfo,
    ScheduleState,
    TriggerState,
    WebhookState,
)
from sosho_engine.execution.model import (
    NodeFailed,
    NodeFinished,
    NodeProgress,
    NodeStarted,
    NodeStatus,
    ProgressSnapshot,
    RunFinished,
    RunStarted,
    RunStatus,
)
from sosho_engine.execution.nodes import RejectedReply
from sosho_engine.execution.runs import PendingHuman, RunDetail, RunSummary, StepSummary
from sosho_engine.host.worker import WorkerHealth
from sosho_engine.spec.catalog import build_catalog, builtin_tools
from sosho_engine.spec.kinds import DEFAULT_QUEUES
from sosho_engine.spec.models import Issue, Workflow
from sosho_engine.store.tables import VersionSummary, WorkflowSummary

HOOK_KEY = "sample"
STAMP = "2026-01-02T03:04:05+00:00"
ALL_KINDS_WORKFLOW = {
    "id": "all-kinds",
    "version": 3,
    "name": "All kinds",
    "description": "One node of each kind.",
    "entry": "start",
    "policy": {"allowed_kinds": ["trigger", "llm", "tool"], "allowed_tools": ["echo"]},
    "nodes": [
        {
            "id": "start",
            "kind": "trigger",
            "mode": "cron",
            "cron": "0 0 * * * *",
            "cron_timezone": "UTC",
        },
        {
            "id": "ask",
            "kind": "llm",
            "role": "main",
            "prompt": "Hi",
            "json_output": True,
            "thinking": "low",
        },
        {
            "id": "act",
            "kind": "agent",
            "role": "subagent",
            "prompt": "Go",
            "skills": ["alpha"],
            "queue": "host",
        },
        {
            "id": "call",
            "kind": "tool",
            "tool": "echo",
            "args": {"value": "{{ input.x }}"},
            "queue": "cloud-io",
        },
        {
            "id": "pick",
            "kind": "router",
            "branches": [{"name": "yes", "when": {"path": "nodes.call.value", "op": "truthy"}}],
            "default": "yes",
        },
        {
            "id": "fan",
            "kind": "map",
            "items": "{{ input.items }}",
            "workflow_id": "child",
            "version": 1,
        },
        {"id": "meet", "kind": "join", "require_all": True},
        {
            "id": "gate",
            "kind": "human",
            "prompt": "Ok?",
            "actions": ["approve", "edit"],
            "default_action": "approve",
        },
        {
            "id": "sub",
            "kind": "subworkflow",
            "workflow_id": "child",
            "version": 2,
            "input": {"a": 1},
        },
        {"id": "nap", "kind": "wait", "seconds": 5},
    ],
    "edges": [
        {"source": "start", "target": "ask"},
        {"source": "pick", "target": "gate", "when": "yes"},
        {
            "source": "gate",
            "target": "ask",
            "when": "edit",
            "loop": True,
            "max_iterations": 3,
            "on_limit": "fail",
        },
    ],
}

PROGRESS = ProgressSnapshot(
    status=RunStatus.WAITING,
    nodes={
        "start": NodeProgress(status=NodeStatus.DONE, attempt=0),
        "gate": NodeProgress(status=NodeStatus.RUNNING, attempt=0),
        "later": NodeProgress(status=NodeStatus.PENDING, attempt=0),
        "other": NodeProgress(status=NodeStatus.SKIPPED, attempt=0),
    },
    steps=2,
    llm_calls=1,
    waiting={"gate": "run1:n:gate:1"},
)
SUMMARY = RunSummary(
    run_id="run1",
    status=RunStatus.WAITING,
    dbos_status="PENDING",
    workflow_id="all-kinds",
    version=3,
    created_at=1767323045000,
    updated_at=1767323046000,
    app_version="v1",
    forked_from=None,
    parent_run_id=None,
)
PENDING = PendingHuman(
    node_id="gate",
    run_id="run1:n:gate:1",
    prompt="Ok?",
    show="draft text",
    actions=["approve", "edit"],
    wait_seconds=86400.0,
    rejected_replies=[
        RejectedReply(reply={"action": "input"}, reason="action input is not offered")
    ],
)
STEP = StepSummary(
    step=4,
    name="node_workflow",
    child_run_id="run1:n:gate:1",
    error=None,
    started_at=1767323045100,
    completed_at=None,
    output={"ok": True},
)
HOOK = WebhookState(node_id="hook", url="http://x/webhooks/a/hook", token=HOOK_KEY)


def validate_response_sample() -> ValidateResponse:
    return ValidateResponse(
        valid=False,
        issues=[
            Issue("cycle", "a cycle needs a loop edge"),
            Issue("x", "m", "n"),
            Issue("w", "m", "n", "warning"),
            Issue("empty_field", "llm field prompt must not be empty", "n", field="prompt"),
        ],
    )


def response_samples() -> dict[str, BaseModel]:
    workflow = Workflow.model_validate(ALL_KINDS_WORKFLOW)
    events = [
        RunStarted(attempt=0, seq=1, workflow_id="all-kinds", version=3),
        NodeStarted(attempt=0, seq=2, node="start"),
        NodeFinished(attempt=0, seq=3, node="start", output={"a": 1}),
        NodeFailed(attempt=1, seq=1, node="ask", error="model error"),
        RunFinished(attempt=1, seq=2, status=RunStatus.FAILED),
    ]
    samples: dict[str, BaseModel] = {
        "catalog": build_catalog(builtin_tools(), ["alpha", "beta"], DEFAULT_QUEUES, ["decision"]),
        "workflow-summary": WorkflowSummary(
            id="all-kinds", name="All kinds", description=None, latest_version=3, created_at=STAMP
        ),
        "version-summary": VersionSummary(version=3, name="All kinds", created_at=STAMP),
        "workflow": workflow,
        "run-summary": SUMMARY,
        "run-detail": RunDetail(
            summary=SUMMARY,
            output=None,
            error=None,
            progress=PROGRESS,
            pending_human=[PENDING],
            steps=[STEP],
        ),
        "pending-human": PENDING,
        "step-summary": STEP,
        "progress-snapshot": PROGRESS,
        "run-ref": RunRef(run_id="run1"),
        "validate-response": validate_response_sample(),
        "trigger-state": TriggerState(
            version=3,
            schedules=[
                ScheduleState(
                    node_id="t", name="wf.a.t", cron="0 0 * * * *", timezone="UTC", next_fire=STAMP
                )
            ],
            webhooks=[HOOK],
            followers=[FollowerState(node_id="w", source_workflow_id="src", on_status="any")],
        ),
        "webhook-state": HOOK,
        "schedule-info": ScheduleInfo(
            name="wf.a.t", schedule="0 0 * * * *", status="ACTIVE", context={"workflow_id": "a"}
        ),
        "health": Health(
            status="ok",
            app_version="v1",
            worker=WorkerHealth(alive=True, version="v1", version_mismatch=False),
        ),
    }
    for event in events:
        samples[f"run-event-{event.type.replace('_', '-')}"] = event
    return samples
