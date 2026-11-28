from engine_support import Api, dig, publish, run_to_end
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine.execution.model import attempt_of
from sosho_engine.execution.scheduler import new_state, node_data
from sosho_engine.spec.models import WorkflowDraft, draft_to_workflow


def _steps(detail: JsonValue) -> list[JsonValue]:
    steps = dig(detail, "steps")
    return steps if isinstance(steps, list) else []


def _step(detail: JsonValue, name: str) -> JsonValue:
    return next((step for step in _steps(detail) if dig(step, "name") == name), None)


def test_node_data_copies_only_the_outputs_a_node_references() -> None:
    nodes: list[JsonValue] = [
        trigger(),
        tool("a", "echo"),
        tool("b", "echo"),
        tool("c", "echo", value="{{nodes.a.value}}"),
    ]
    edges: list[JsonValue] = [edge("start", "a"), edge("a", "b"), edge("b", "c")]
    spec = draft_to_workflow(WorkflowDraft.model_validate(draft(nodes, edges)), "w", 1)
    state = new_state(spec, "start", {"x": 1})
    state.outputs["a"] = {"value": 1}
    state.outputs["b"] = {"value": 2}
    data = node_data(state, spec.node_map()["c"])
    assert data["nodes"] == {"a": {"value": 1}}
    assert data["input"] == {"x": 1}


def test_run_records_deadline_and_placement_in_one_plan_step(api: Api) -> None:
    wid = unique("e8")
    child: Spec = draft([trigger(), tool("a", "echo")], [edge("start", "a")])
    publish(api, child, f"{wid}c")
    sub: Spec = {"id": "sub", "kind": "subworkflow", "workflow_id": f"{wid}c", "version": 1}
    parent = draft([trigger(), sub], [edge("start", "sub")])
    publish(api, parent, wid)
    detail = run_to_end(api, wid)
    plan = dig(_step(detail, "plan_run"), "output")
    assert dig(plan, "direct_roles") == ["decision"]
    assert dig(plan, "child_seconds", "sub") == 3600
    assert isinstance(dig(plan, "deadline_ms"), int)
    assert _step(detail, "DBOS.getStatus") is None
    assert _step(detail, "clock") is not None


def test_attempt_comes_from_the_dbos_recovery_attempt() -> None:
    assert [attempt_of(None), attempt_of(0), attempt_of(1), attempt_of(3)] == [0, 0, 0, 2]
