from engine_support import Api, dig, publish, run_to_end
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine.execution.model import Failed
from sosho_engine.execution.scheduler import FAILED_PATH, apply_outcome, new_state, settle
from sosho_engine.spec.models import Workflow, WorkflowDraft, draft_to_workflow


def _router() -> Spec:
    return {
        "id": "pick",
        "kind": "router",
        "continue_on_error": True,
        "branches": [{"name": "one", "when": {"path": "input.n", "op": "eq", "value": 1}}],
    }


def _spec() -> tuple[list[JsonValue], list[JsonValue]]:
    nodes: list[JsonValue] = [
        trigger(),
        _router(),
        tool("branch", "echo", value="one"),
        tool("report", "echo", value="{{nodes.pick.error}}"),
    ]
    edges: list[JsonValue] = [
        edge("start", "pick"),
        edge("pick", "branch", "one"),
        edge("pick", "report"),
    ]
    return nodes, edges


def _workflow() -> Workflow:
    nodes, edges = _spec()
    return draft_to_workflow(WorkflowDraft.model_validate(draft(nodes, edges)), "w", 1)


def test_failed_router_marks_branch_edges_failed_path_and_records_the_failure() -> None:
    state = new_state(_workflow(), "start", {})
    assert settle(state) == ["pick"]
    apply_outcome(state, "pick", Failed(error="router pick matched no branch"))
    assert state.edge_states[1] == FAILED_PATH
    assert state.failures == {"pick": "router pick matched no branch"}
    assert settle(state) == ["report"]
    assert state.statuses["branch"] == "skipped"


def test_run_with_a_failure_under_continue_on_error_reports_it_in_the_output(api: Api) -> None:
    wid = unique("e7")
    publish(api, draft(*_spec()), wid)
    detail = run_to_end(api, wid, {"n": 2})
    assert dig(detail, "summary", "status") == "succeeded"
    assert dig(detail, "output", "failures", "pick") == "router pick matched no branch"
    assert dig(detail, "output", "output", "report", "value") == "router pick matched no branch"
