import pytest
from flows import Spec, draft, edge, llm, tool, trigger
from pydantic import JsonValue, ValidationError
from sosho_engine.spec.catalog import builtin_tools
from sosho_engine.spec.models import Workflow, WorkflowDraft, draft_to_workflow
from sosho_engine.spec.validation import CheckEnv, SpecInvalidError, check_draft, check_workflow

Nodes = list[JsonValue]


def _workflow(nodes: Nodes, edges: Nodes, **extra: JsonValue) -> Workflow:
    return draft_to_workflow(WorkflowDraft.model_validate(draft(nodes, edges, **extra)), "wf", 1)


def _issues(
    nodes: Nodes, edges: Nodes, known: set[str] | None = None, **extra: JsonValue
) -> set[str]:
    tools = builtin_tools().by_name() if known is not None else None
    spec = _workflow(nodes, edges, **extra)
    return {issue.code for issue in check_workflow(spec, CheckEnv(tools=tools)).issues}


def _router() -> Spec:
    branch: Spec = {"name": "x", "when": {"path": "input.a"}}
    return {"id": "r", "kind": "router", "branches": [branch]}


def _chain() -> tuple[Nodes, Nodes]:
    nodes: Nodes = [trigger(), tool("a", "echo"), tool("b", "echo")]
    return nodes, [edge("start", "a"), edge("a", "b")]


def test_valid_linear_workflow_has_no_issues() -> None:
    nodes: Nodes = [trigger(), tool("a", "echo")]
    assert _issues(nodes, [edge("start", "a")], {"echo"}) == set()


def test_unknown_entry_and_non_trigger_entry_are_reported() -> None:
    nodes: Nodes = [trigger("t"), tool("start", "echo")]
    assert "entry_not_trigger" in _issues(nodes, [edge("t", "start")])
    assert "unknown_entry" in _issues([trigger("t")], [])


def test_duplicate_node_ids_are_reported() -> None:
    nodes: Nodes = [trigger(), tool("a", "echo"), tool("a", "echo")]
    assert "duplicate_node" in _issues(nodes, [])


def test_dangling_edge_is_reported() -> None:
    assert "dangling_edge" in _issues([trigger()], [edge("start", "ghost")])


def test_unreachable_node_is_reported() -> None:
    nodes: Nodes = [trigger(), tool("a", "echo"), tool("b", "echo")]
    assert "unreachable" in _issues(nodes, [edge("start", "a")])


def test_cycle_without_loop_edge_is_reported() -> None:
    nodes, edges = _chain()
    assert "cycle" in _issues(nodes, [*edges, edge("b", "a")])


def test_loop_edge_needs_a_cap_and_must_point_back() -> None:
    nodes, edges = _chain()
    assert "loop_unbounded" in _issues(nodes, [*edges, edge("b", "a", loop=True)])
    assert _issues(nodes, [*edges, edge("b", "a", loop=True, max_iterations=3)]) == set()
    assert "loop_not_back" in _issues(nodes, [*edges, edge("a", "b", loop=True, max_iterations=2)])


def test_loop_cap_above_the_limit_is_refused() -> None:
    edges: Nodes = [edge("start", "start", loop=True, max_iterations=51)]
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft([trigger()], edges))


def test_join_needs_two_inputs_and_other_nodes_may_not_merge() -> None:
    join: Spec = {"id": "j", "kind": "join"}
    assert "join_inputs" in _issues([trigger(), join], [edge("start", "j")])
    nodes: Nodes = [trigger(), tool("a", "echo"), tool("b", "echo"), tool("c", "echo")]
    edges: Nodes = [edge("start", "a"), edge("start", "b"), edge("a", "c"), edge("b", "c")]
    assert "missing_join" in _issues(nodes, edges)


def test_branch_names_are_checked() -> None:
    nodes: Nodes = [trigger(), _router(), tool("a", "echo")]
    assert "unknown_branch" in _issues(nodes, [edge("start", "r"), edge("r", "a", "nope")])
    plain: Nodes = [trigger(), tool("a", "echo")]
    assert "when_source" in _issues(plain, [edge("start", "a", "x")])
    router: Spec = {**_router(), "default": "ghost"}
    assert "unknown_default" in _issues([trigger(), router], [edge("start", "r")])
    empty: Spec = {**_router(), "branches": []}
    nodes: Nodes = [trigger(), empty, tool("a", "echo")]
    found = _issues(nodes, [edge("start", "r"), edge("r", "a", "x")])
    assert {"no_branches", "unknown_branch"} <= set(found)


def test_queue_and_timeout_only_fit_work_nodes() -> None:
    wait: Spec = {
        "id": "w",
        "kind": "wait",
        "seconds": 1,
        "queue": "cloud-io",
        "timeout_seconds": 5,
    }
    codes = _issues([trigger(), wait], [edge("start", "w")])
    assert {"queue_kind", "timeout_kind"} <= codes


def test_policy_denies_kinds_and_tools() -> None:
    nodes: Nodes = [trigger(), llm("a", "hi"), tool("b", "echo")]
    edges: Nodes = [edge("start", "a"), edge("a", "b")]
    policy: Spec = {"allowed_kinds": ["trigger", "tool"], "allowed_tools": []}
    assert {"kind_denied", "tool_denied"} <= _issues(nodes, edges, policy=policy)


def test_unknown_tool_and_unknown_template_reference_are_reported() -> None:
    nodes: Nodes = [trigger(), tool("a", "ghost", value="{{nodes.zzz.out}}")]
    codes = _issues(nodes, [edge("start", "a")], {"echo"})
    assert {"unknown_tool", "unknown_reference"} <= codes


def test_trigger_modes_need_their_fields() -> None:
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft([trigger(mode="cron")], []))
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft([trigger(mode="workflow_finished")], []))


def test_extra_fields_and_bad_ids_are_refused() -> None:
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft([trigger(surprise=1)], []))
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft([trigger("bad id")], []))


def test_check_draft_returns_the_workflow_and_require_raises_with_all_issues() -> None:
    good = check_draft(WorkflowDraft.model_validate(draft([trigger()], [])), "wf", 4)
    assert good.require().version == 4
    bad = check_draft(
        WorkflowDraft.model_validate(draft([trigger()], [edge("start", "ghost")])), "wf", 1
    )
    with pytest.raises(SpecInvalidError) as caught:
        bad.require()
    assert caught.value.issues[0].code == "dangling_edge"


def test_workflow_model_round_trips_through_json() -> None:
    spec = draft_to_workflow(WorkflowDraft.model_validate(draft([trigger()], [])), "wf", 3)
    assert Workflow.model_validate_json(spec.model_dump_json()) == spec


def _human(**extra: JsonValue) -> Spec:
    return {"id": "h", "kind": "human", "prompt": "ok?", **extra}


@pytest.mark.parametrize(
    ("human", "code"),
    [
        (_human(actions=[]), "no_actions"),
        (_human(actions=["approve"], default_action="reject"), "default_action_not_offered"),
        (_human(default_action="input"), "missing_default_value"),
        (_human(default_action="edit", default_value=None), "missing_default_value"),
    ],
)
def test_human_node_edits_give_issues_and_do_not_fail_the_parse(human: Spec, code: str) -> None:
    assert code in _issues([trigger(), human], [edge("start", "h")])


def test_valid_human_defaults_give_no_issue() -> None:
    human = _human(actions=["input"], default_action="input", default_value="x")
    assert _issues([trigger(), human], [edge("start", "h")]) == set()


def test_cron_field_count_and_empty_source_are_issues_not_parse_errors() -> None:
    cron = trigger(mode="cron", cron="* * * * *")
    assert "bad_cron" in _issues([cron], [])
    finished = trigger(mode="workflow_finished", source_workflow_id="")
    assert "no_source_workflow" in _issues([finished], [])


def _agent(**extra: JsonValue) -> Spec:
    return {"id": "a", "kind": "agent", "role": "main", "prompt": "go", **extra}


@pytest.mark.parametrize(
    ("node", "field"),
    [
        (llm("a", ""), "prompt"),
        (llm("a", "x", role="  "), "role"),
        (_agent(prompt="\n\t "), "prompt"),
        (_agent(role=""), "role"),
        (_human(prompt=" "), "prompt"),
        (tool("a", ""), "tool"),
    ],
)
def test_empty_required_text_gives_an_issue_with_node_and_field(node: Spec, field: str) -> None:
    nodes: Nodes = [trigger(), node]
    spec = _workflow(nodes, [edge("start", str(node["id"]))])
    found = [i for i in check_workflow(spec).issues if i.code == "empty_field"]
    assert [(i.node, i.field, i.severity) for i in found] == [(node["id"], field, "error")]
    with pytest.raises(SpecInvalidError):
        check_workflow(spec).require()


def test_filled_required_text_gives_no_empty_field_issue() -> None:
    nodes: Nodes = [trigger(), llm("a", "x"), _agent(id="b"), tool("t", "echo")]
    edges: Nodes = [edge("start", "a"), edge("a", "b"), edge("b", "t")]
    assert "empty_field" not in _issues(nodes, edges)
