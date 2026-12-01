import json
import sqlite3
from contextlib import closing
from pathlib import Path

import engine_support
import pytest
from engine_support import Api, dig, publish_unchecked, run_to_end
from flows import Spec, draft, edge, llm, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine.execution.scheduler import complete, new_state
from sosho_engine.spec.catalog import apply_role_defaults
from sosho_engine.spec.kinds import AgentNode, HumanNode, LlmNode
from sosho_engine.spec.models import Workflow, WorkflowDraft, draft_to_workflow
from sosho_engine.spec.validation import CheckEnv, check_workflow
from sosho_engine.store.repository import Store

Nodes = list[JsonValue]
DIRECT = ["decision"]


def _workflow(nodes: Nodes, edges: Nodes | None = None) -> Workflow:
    body = WorkflowDraft.model_validate(draft(nodes, edges or [edge("start", "n")]))
    return draft_to_workflow(body, "wf", 1)


@pytest.mark.parametrize(
    ("role", "expected"),
    [("main", []), ("decision", []), ("ghost", [("role_unknown", "error")])],
)
def test_llm_role_must_be_a_pi_role_or_a_direct_role(
    role: str, expected: list[tuple[str, str]]
) -> None:
    spec = _workflow([trigger(), llm("n", "hi", role=role)])
    checked = check_workflow(spec, CheckEnv(direct_roles=DIRECT))
    assert [(issue.code, issue.severity) for issue in checked.issues] == expected


def test_retry_on_a_tool_with_a_side_effect_is_a_warning_that_does_not_block() -> None:
    retry: Spec = {"max_attempts": 2, "interval_seconds": 0.0, "backoff_rate": 1.0}
    node: Spec = {**tool("n", "notify", value=1), "retry": retry}
    env = CheckEnv(tools=engine_support.test_tools().by_name())
    checked = check_workflow(_workflow([trigger(), node]), env)
    assert [(issue.code, issue.severity) for issue in checked.issues] == [
        ("retry_side_effect", "warning")
    ]
    assert checked.errors == []
    assert checked.require().id == "wf"


@pytest.mark.parametrize("action", ["input", "edit"])
def test_human_input_and_edit_defaults_need_a_value(action: str) -> None:
    body: Spec = {"id": "n", "kind": "human", "prompt": "p", "actions": [action]}
    body["default_action"] = action
    bare = check_workflow(_workflow([trigger(), body]))
    assert [issue.code for issue in bare.issues] == ["missing_default_value"]
    assert HumanNode.model_validate({**body, "default_value": ""}).default_value == ""
    assert check_workflow(_workflow([trigger(), {**body, "default_value": ""}])).issues == ()


def test_role_defaults_fill_unset_values_and_keep_the_node_values() -> None:
    plain = LlmNode.model_validate({"id": "n", "role": "local-uncensored", "prompt": "p"})
    pi = apply_role_defaults(plain, DIRECT)
    assert (pi.timeout_seconds, pi.temperature, pi.max_tokens) == (600, None, None)
    direct = LlmNode.model_validate({"id": "n", "role": "decision", "prompt": "p"})
    filled = apply_role_defaults(direct, DIRECT)
    assert (filled.timeout_seconds, filled.max_tokens) == (120, 1024)
    own = LlmNode.model_validate(
        {"id": "n", "role": "decision", "prompt": "p", "max_tokens": 5, "timeout_seconds": 9}
    )
    kept = apply_role_defaults(own, DIRECT)
    assert (kept.timeout_seconds, kept.max_tokens) == (9, 5)


def test_a_failed_node_does_not_take_a_loop_edge() -> None:
    nodes: Nodes = [trigger(), tool("work", "echo"), tool("after", "echo")]
    edges: Nodes = [
        edge("start", "work"),
        edge("work", "after"),
        edge("work", "work", loop=True, max_iterations=3),
    ]
    state = new_state(_workflow(nodes, edges), "start", {})
    complete(state, "work", {"error": "boom"}, failed=True)
    assert state.loop_counts == {}
    complete(state, "work", {"value": 1})
    assert state.loop_counts == {2: 1}


def test_run_start_repeats_the_tool_check(api: Api) -> None:
    wid = unique("rstool")
    publish_unchecked(api, draft([trigger(), tool("n", "ghost")], [edge("start", "n")]), wid)
    detail = run_to_end(api, wid)
    assert dig(detail, "summary", "status") == "failed"
    assert "unknown_tool" in str(dig(detail, "error"))


def test_run_start_repeats_the_skill_and_child_checks(api: Api) -> None:
    agent: Spec = {"id": "n", "kind": "agent", "role": "main", "prompt": "p", "skills": ["ghost"]}
    wid = unique("rsskill")
    publish_unchecked(api, draft([trigger(), agent], [edge("start", "n")]), wid)
    assert "unknown_skill" in str(dig(run_to_end(api, wid), "error"))
    child = unique("rschild")
    publish_unchecked(api, draft([trigger(), tool("c", "count")], [edge("start", "c")]), child)
    sub: Spec = {"id": "n", "kind": "subworkflow", "workflow_id": child, "version": 1}
    parent = unique("rsparent")
    body = draft([trigger(), sub], [edge("start", "n")], policy={"allowed_tools": ["echo"]})
    publish_unchecked(api, body, parent)
    assert "child_policy_denied" in str(dig(run_to_end(api, parent), "error"))


def test_templated_tool_args_are_validated_after_rendering(api: Api) -> None:
    wid = unique("targs")
    node = tool("n", "flaky", tag="{{input.tag}}")
    publish_unchecked(api, draft([trigger(), node], [edge("start", "n")]), wid)
    detail = run_to_end(api, wid, {"tag": ["not", "text"]})
    assert dig(detail, "summary", "status") == "failed"
    error = str(dig(detail, "error"))
    assert "tool flaky args are not valid" in error
    assert "tag" in error


def test_catalog_lists_kind_flags_outputs_and_direct_roles(api: Api) -> None:
    body = api.get("/nodes").body
    assert dig(body, "direct_roles") == DIRECT
    listed = dig(body, "kinds")
    assert isinstance(listed, list)
    kinds = {str(dig(item, "kind")): item for item in listed}
    assert "skill" not in kinds
    assert dig(kinds["agent"], "outputs") == [
        "text",
        "truncated",
        "role",
        "usage",
        "tool_calls",
        "duration_ms",
        "workdir",
        "skills",
    ]
    assert [dig(kinds["router"], key) for key in ("queue", "retry", "timeout")] == [
        False,
        True,
        False,
    ]
    assert dig(kinds["human"], "outputs") == ["action", "value", "branch", "timed_out"]


def test_stored_skill_nodes_and_human_defaults_load_as_current_nodes(tmp_path: Path) -> None:
    path = tmp_path / "store.sqlite"
    store = Store(f"sqlite:///{path}")
    store.create_tables()
    first = draft_to_workflow(WorkflowDraft.model_validate(draft([trigger()], [])), "old", 1)
    store.create_workflow("old", "old", None, first)
    skill: Spec = {
        "id": "n",
        "kind": "skill",
        "skill": "alpha",
        "task": "do it",
        "role": "main",
        "max_turns": 7,
    }
    human: Spec = {"id": "h", "kind": "human", "prompt": "p", "default_action": "input"}
    human["actions"] = ["input"]
    old = draft([trigger(), skill, human], [edge("start", "n"), edge("start", "h")])
    old["policy"] = {"allowed_kinds": ["trigger", "skill", "human"]}
    text = json.dumps({**old, "id": "old", "version": 1})
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute("UPDATE engine_workflow_versions SET spec = ?", (text,))
    loaded = store.get_version("old", 1)
    agent = loaded.node_map()["n"]
    assert isinstance(agent, AgentNode)
    assert (agent.prompt, agent.skills, agent.max_turns) == ("do it", ["alpha"], 7)
    assert agent.instructions == "Use the skill alpha for this task."
    assert loaded.policy.allowed_kinds == ["trigger", "agent", "human"]
    gate = loaded.node_map()["h"]
    assert isinstance(gate, HumanNode)
    assert gate.default_value == ""
