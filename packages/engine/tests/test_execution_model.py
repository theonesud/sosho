import subprocess
import sys

import pytest
from pydantic import JsonValue, TypeAdapter, ValidationError
from sosho_engine.execution.model import (
    ACTIVE_STATUSES,
    DBOS_TO_RUN,
    ChildId,
    FollowUpChild,
    NodeChild,
    NodeOutcome,
    ProgressSnapshot,
    RunEvent,
    RunStatus,
    UnknownDbosStatusError,
    dbos_statuses,
    engine_status,
)

OUTCOME: TypeAdapter[NodeOutcome] = TypeAdapter(NodeOutcome)
EVENT: TypeAdapter[RunEvent] = TypeAdapter(RunEvent)


@pytest.mark.parametrize(
    ("raw", "waiting", "expected"),
    [
        ("ENQUEUED", False, RunStatus.PENDING),
        ("DELAYED", False, RunStatus.PENDING),
        ("PENDING", False, RunStatus.RUNNING),
        ("PENDING", True, RunStatus.WAITING),
        ("SUCCESS", False, RunStatus.SUCCEEDED),
        ("ERROR", False, RunStatus.FAILED),
        ("MAX_RECOVERY_ATTEMPTS_EXCEEDED", False, RunStatus.FAILED),
        ("CANCELLED", True, RunStatus.CANCELLED),
    ],
)
def test_engine_status_maps_every_known_dbos_status(
    raw: str, waiting: bool, expected: RunStatus
) -> None:
    assert engine_status(raw, waiting) is expected


def test_unknown_dbos_status_raises_instead_of_mapping_to_failed() -> None:
    with pytest.raises(UnknownDbosStatusError, match="SUSPENDED"):
        engine_status("SUSPENDED")


def test_active_statuses_are_the_dbos_names_of_pending_and_running_runs() -> None:
    assert {"PENDING", "ENQUEUED", "DELAYED"} == ACTIVE_STATUSES
    assert set(DBOS_TO_RUN) >= ACTIVE_STATUSES
    assert dbos_statuses(RunStatus.FAILED) == ["ERROR", "MAX_RECOVERY_ATTEMPTS_EXCEEDED"]
    assert dbos_statuses(RunStatus.WAITING) == dbos_statuses(RunStatus.RUNNING) == ["PENDING"]


@pytest.mark.parametrize("node", ["a", "finished", "f", "n", "x-1_y"])
def test_child_ids_round_trip_and_never_collide(node: str) -> None:
    child = NodeChild(run_id="r", node_id=node, execution=2)
    item = NodeChild(run_id="r", node_id=node, execution=2, item=7)
    follow = FollowUpChild(run_id="r", index=2)
    built = {ChildId.build(child), ChildId.build(item), ChildId.build(follow)}
    assert len(built) == 3
    assert ChildId.parse(ChildId.build(child)) == child
    assert ChildId.parse(ChildId.build(item)) == item
    assert ChildId.parse(ChildId.build(follow)) == follow


def test_child_id_shapes_are_fixed() -> None:
    assert ChildId.build(NodeChild(run_id="r", node_id="a", execution=1)) == "r:n:a:1"
    assert ChildId.build(NodeChild(run_id="r", node_id="a", execution=1, item=3)) == "r:n:a:1:3"
    assert ChildId.build(FollowUpChild(run_id="r", index=0)) == "r:f:0"


def test_child_id_of_a_child_run_parses_from_the_right() -> None:
    parent = ChildId.build(NodeChild(run_id="r", node_id="fan", execution=1, item=0))
    nested = NodeChild(run_id=parent, node_id="n", execution=3)
    assert ChildId.parse(ChildId.build(nested)) == nested


@pytest.mark.parametrize("text", ["", "r", "r:a:1", "r:n:1:1", "r:f:x", "r:n:a:x"])
def test_child_id_parse_returns_none_for_other_ids(text: str) -> None:
    assert ChildId.parse(text) is None


def test_node_outcome_is_discriminated_by_type() -> None:
    done = OUTCOME.validate_python({"type": "succeeded", "output": {"a": 1}, "llm_calls": 2})
    failed = OUTCOME.validate_python({"type": "failed", "error": "boom", "charge": 3})
    waiting = OUTCOME.validate_python({"type": "waiting", "child_id": "r:n:h:1"})
    assert [type(item).__name__ for item in (done, failed, waiting)] == [
        "Succeeded",
        "Failed",
        "Waiting",
    ]
    with pytest.raises(ValidationError):
        OUTCOME.validate_python({"type": "other"})
    with pytest.raises(ValidationError):
        OUTCOME.validate_python({"output": {}})


def test_run_events_carry_attempt_and_seq() -> None:
    started = EVENT.validate_python(
        {"type": "run_started", "attempt": 0, "seq": 1, "workflow_id": "w", "version": 2}
    )
    assert started.attempt == 0
    assert started.seq == 1
    bodies: list[dict[str, JsonValue]] = [
        {"type": "node_started", "attempt": 0, "seq": 2, "node": "a"},
        {"type": "node_finished", "attempt": 0, "seq": 3, "node": "a", "output": {}},
        {"type": "node_failed", "attempt": 1, "seq": 1, "node": "a", "error": "x"},
        {"type": "run_finished", "attempt": 1, "seq": 2, "status": "failed"},
    ]
    for body in bodies:
        assert EVENT.validate_python(body).model_dump(mode="json") == body
    with pytest.raises(ValidationError):
        EVENT.validate_python({"type": "node_started", "node": "a"})


def test_progress_snapshot_nodes_carry_status_and_attempt() -> None:
    snapshot = ProgressSnapshot.model_validate(
        {
            "status": "waiting",
            "nodes": {
                "a": {"status": "done", "attempt": 0},
                "h": {"status": "running", "attempt": 1},
            },
            "steps": 2,
            "llm_calls": 0,
            "waiting": {"h": "r:n:h:1"},
        }
    )
    assert snapshot.nodes["h"].attempt == 1
    assert snapshot.status is RunStatus.WAITING
    with pytest.raises(ValidationError):
        ProgressSnapshot.model_validate({"status": "running", "nodes": {"a": "done"}})


def test_pure_modules_never_import_dbos() -> None:
    code = (
        "import pkgutil, sys, importlib\n"
        "import sosho_engine.spec as spec\n"
        "names = [m.name for m in pkgutil.iter_modules(spec.__path__, 'sosho_engine.spec.')]\n"
        "names += ['sosho_engine.execution.model', 'sosho_engine.execution.scheduler']\n"
        "[importlib.import_module(name) for name in names]\n"
        "bad = sorted(m for m in sys.modules if m == 'dbos' or m.startswith('dbos.'))\n"
        "sys.exit(1 if bad else 0)\n"
    )
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", code], capture_output=True, text=True, check=False
    )
    assert result.returncode == 0, result.stderr
