import pytest
from engine_support import Api, Reply, dig, wait_terminal
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue, ValidationError
from sosho_engine.spec.models import WorkflowDraft

Nodes = list[JsonValue]


def _new(api: Api) -> str:
    workflow_id = unique("save")
    assert api.post("/workflows", {"id": workflow_id, "name": workflow_id}).status == 201
    return workflow_id


def _save(
    api: Api, nodes: Nodes, edges: Nodes, wid: str | None = None, **extra: JsonValue
) -> Reply:
    return api.post(f"/workflows/{wid or _new(api)}/versions", draft(nodes, edges, **extra))


def _codes(reply: Reply) -> set[str]:
    issues = dig(reply.body, "error", "issues")
    assert isinstance(issues, list), reply.text
    return {str(dig(issue, "code")) for issue in issues}


def _refused(reply: Reply, code: str) -> None:
    assert reply.status == 422, reply.text
    assert code in _codes(reply), reply.text


def _sub(node_id: str, workflow_id: str, version: int = 1) -> Spec:
    return {"id": node_id, "kind": "subworkflow", "workflow_id": workflow_id, "version": version}


def test_save_refuses_a_node_that_runs_another_version_of_its_own_workflow(api: Api) -> None:
    wid = _new(api)
    assert _save(api, [trigger()], [], wid).status == 201
    reply = _save(api, [trigger(), _sub("again", wid, 1)], [edge("start", "again")], wid)
    _refused(reply, "self_reference")


def test_save_refuses_a_child_whose_nodes_the_parent_policy_denies(api: Api) -> None:
    child = _new(api)
    nodes: Nodes = [trigger(), tool("t", "count", value=1)]
    assert _save(api, nodes, [edge("start", "t")], child).status == 201
    parent: Nodes = [trigger(), _sub("inner", child)]
    policy: Spec = {"allowed_tools": ["echo"]}
    reply = _save(api, parent, [edge("start", "inner")], policy=policy)
    _refused(reply, "child_policy_denied")


def test_save_refuses_a_template_that_reads_a_node_that_is_not_upstream(api: Api) -> None:
    nodes: Nodes = [trigger(), tool("a", "echo", value="{{nodes.b.value}}"), tool("b", "echo")]
    _refused(_save(api, nodes, [edge("start", "a"), edge("a", "b")]), "not_upstream")


def test_save_refuses_a_template_path_with_an_unknown_root(api: Api) -> None:
    nodes: Nodes = [trigger(), tool("a", "echo", value="x {{foo.bar}}")]
    _refused(_save(api, nodes, [edge("start", "a")]), "bad_template_path")


def test_run_fails_the_node_when_a_template_path_is_missing(api: Api) -> None:
    wid = _new(api)
    nodes: Nodes = [trigger(), tool("a", "echo", value="hi {{input.nope}}")]
    assert _save(api, nodes, [edge("start", "a")], wid).status == 201
    run = api.post(f"/workflows/{wid}/runs", {"input": {}})
    run_id = str(dig(run.body, "run_id"))
    assert wait_terminal(api, run_id) == "failed"
    assert "input.nope" in str(dig(api.get(f"/runs/{run_id}").body, "error"))


def test_save_refuses_two_edges_between_the_same_nodes(api: Api) -> None:
    nodes: Nodes = [trigger(), tool("a", "echo")]
    _refused(_save(api, nodes, [edge("start", "a"), edge("start", "a")]), "duplicate_edge")


def test_save_refuses_duplicate_router_branch_names_and_human_actions(api: Api) -> None:
    when: Spec = {"path": "input.x"}
    branches: list[JsonValue] = [{"name": "go", "when": when}, {"name": "go", "when": when}]
    router: Spec = {"id": "r", "kind": "router", "branches": branches}
    _refused(_save(api, [trigger(), router], [edge("start", "r")]), "duplicate_branch")
    human: Spec = {
        "id": "h",
        "kind": "human",
        "prompt": "ok?",
        "actions": ["approve", "approve"],
        "default_action": "approve",
    }
    _refused(_save(api, [trigger(), human], [edge("start", "h")]), "duplicate_action")


def test_save_checks_tool_args_with_the_tool_parameter_model(api: Api) -> None:
    bad: Nodes = [trigger(), tool("a", "text_join", parts=5)]
    _refused(_save(api, bad, [edge("start", "a")]), "bad_tool_args")
    absent: Nodes = [trigger(), tool("a", "text_join")]
    _refused(_save(api, absent, [edge("start", "a")]), "bad_tool_args")
    templated: Nodes = [trigger(), tool("a", "text_join", parts="{{input.parts}}")]
    assert _save(api, templated, [edge("start", "a")]).status == 201


def test_save_refuses_retry_on_a_tool_that_is_not_idempotent(api: Api) -> None:
    retry: Spec = {"max_attempts": 3, "interval_seconds": 0.0, "backoff_rate": 1.0}
    unsafe: Spec = {**tool("a", "effect", value=1), "retry": retry}
    _refused(_save(api, [trigger(), unsafe], [edge("start", "a")]), "retry_not_idempotent")
    safe: Spec = {**tool("a", "count", value=1), "retry": retry}
    assert _save(api, [trigger(), safe], [edge("start", "a")]).status == 201


def test_save_refuses_a_skill_listed_twice_on_an_agent(api: Api) -> None:
    agent: Spec = {
        "id": "n",
        "kind": "agent",
        "role": "local-uncensored",
        "prompt": "go",
        "skills": ["alpha", "alpha"],
    }
    _refused(_save(api, [trigger(), agent], [edge("start", "n")]), "duplicate_skill")


@pytest.mark.parametrize(
    "node",
    [
        {"mode": "webhook", "cron": "0 0 * * * *"},
        {"mode": "manual", "on_status": "any"},
        {"mode": "cron", "cron": "0 0 * * * *", "source_workflow_id": "x"},
        {"mode": "workflow_finished", "source_workflow_id": "x", "cron_timezone": "UTC"},
    ],
)
def test_trigger_refuses_fields_that_belong_to_another_mode(node: Spec) -> None:
    body: Nodes = [{**trigger(), **node}]
    with pytest.raises(ValidationError):
        WorkflowDraft.model_validate(draft(body, []))


def test_trigger_without_a_mode_is_manual() -> None:
    parsed = WorkflowDraft.model_validate(draft([trigger()], []))
    assert parsed.nodes[0].kind == "trigger"
    assert parsed.nodes[0].mode == "manual"
