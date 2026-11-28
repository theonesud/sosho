import json
import os
from pathlib import Path

import pytest
from pydantic import JsonValue
from sosho_engine.spec.catalog import builtin_tools
from sosho_engine.spec.models import Workflow, WorkflowDraft, draft_to_workflow
from sosho_engine.spec.validation import CheckEnv, check_workflow

FIXTURE = Path(__file__).parents[2] / "web" / "src" / "state" / "fixtures" / "link-cases.json"
REGENERATE = "SOSHO_WRITE_FIXTURES"
Spec = dict[str, JsonValue]


def _start() -> Spec:
    return {"id": "start", "kind": "trigger"}


def _tool(node_id: str) -> Spec:
    return {"id": node_id, "kind": "tool", "tool": "echo"}


def _router(node_id: str, *names: str) -> Spec:
    branches: list[JsonValue] = [
        {"name": name, "when": {"path": "input.x", "op": "truthy"}} for name in names
    ]
    return {"id": node_id, "kind": "router", "branches": branches}


def _edge(source: str, target: str, **extra: JsonValue) -> Spec:
    return {"source": source, "target": target, **extra}


def _case(
    name: str, nodes: list[JsonValue], edges: list[JsonValue], codes: list[str]
) -> dict[str, JsonValue]:
    draft: dict[str, JsonValue] = {"name": name, "nodes": nodes, "edges": edges, "entry": "start"}
    workflow = draft_to_workflow(WorkflowDraft.model_validate(draft), "case", 1)
    expected: list[JsonValue] = list(codes)
    return {
        "name": name,
        "workflow": workflow.model_dump(mode="json"),
        "expected_issue_codes": expected,
    }


def _entry_cases() -> list[dict[str, JsonValue]]:
    human: Spec = {"id": "ask", "kind": "human", "prompt": "ok?"}
    return [
        _case("linear flow is valid", [_start(), _tool("a")], [_edge("start", "a")], []),
        _case(
            "edge into a trigger",
            [_start(), _tool("a"), {"id": "other", "kind": "trigger"}],
            [_edge("start", "a"), _edge("a", "other")],
            ["trigger_input"],
        ),
        _case(
            "when on a trigger source",
            [_start(), _tool("a")],
            [_edge("start", "a", when="go")],
            ["when_source"],
        ),
        _case(
            "when on a tool source",
            [_start(), _tool("a"), _tool("b")],
            [_edge("start", "a"), _edge("a", "b", when="yes")],
            ["when_source"],
        ),
        _case(
            "when on a router source",
            [_start(), _router("pick", "yes"), _tool("a")],
            [_edge("start", "pick"), _edge("pick", "a", when="yes")],
            [],
        ),
        _case(
            "when on a human source",
            [_start(), human, _tool("a")],
            [_edge("start", "ask"), _edge("ask", "a", when="approve")],
            [],
        ),
    ]


def _join_cases() -> list[dict[str, JsonValue]]:
    join: Spec = {"id": "meet", "kind": "join"}
    return [
        _case(
            "two forward inputs without a join",
            [_start(), _tool("a"), _tool("b"), _tool("c")],
            [_edge("start", "a"), _edge("start", "b"), _edge("a", "c"), _edge("b", "c")],
            ["missing_join"],
        ),
        _case(
            "two forward inputs with a join",
            [_start(), _tool("a"), _tool("b"), join],
            [_edge("start", "a"), _edge("start", "b"), _edge("a", "meet"), _edge("b", "meet")],
            [],
        ),
        _case(
            "same edge twice into a join",
            [_start(), _tool("a"), join],
            [_edge("start", "a"), _edge("a", "meet"), _edge("a", "meet")],
            ["duplicate_edge"],
        ),
        _case(
            "same edge twice into a tool",
            [_start(), _tool("a")],
            [_edge("start", "a"), _edge("start", "a")],
            ["duplicate_edge", "missing_join"],
        ),
    ]


def _loop_cases() -> list[dict[str, JsonValue]]:
    loop = {"loop": True, "max_iterations": 3}
    join: Spec = {"id": "meet", "kind": "join"}
    return [
        _case(
            "cycle without a loop edge",
            [_start(), join, _tool("a")],
            [_edge("start", "meet"), _edge("meet", "a"), _edge("a", "meet")],
            ["cycle"],
        ),
        _case(
            "loop edge without max_iterations",
            [_start(), _tool("a"), _tool("b")],
            [_edge("start", "a"), _edge("a", "b"), _edge("b", "a", loop=True)],
            ["loop_unbounded"],
        ),
        _case(
            "loop edge with max_iterations and an exit branch",
            [_start(), _tool("a"), _router("gate", "again", "done"), _tool("b")],
            [
                _edge("start", "a"),
                _edge("a", "gate"),
                _edge("gate", "a", when="again", **loop),
                _edge("gate", "b", when="done"),
            ],
            [],
        ),
    ]


def _cases() -> list[dict[str, JsonValue]]:
    return [*_entry_cases(), *_join_cases(), *_loop_cases()]


def _codes(workflow: JsonValue) -> list[str]:
    env = CheckEnv(tools=builtin_tools().by_name(), skills=set())
    issues = check_workflow(Workflow.model_validate(workflow), env).issues
    return sorted({issue.code for issue in issues})


def test_committed_link_cases_match_the_cases_in_this_file() -> None:
    cases = _cases()
    if os.environ.get(REGENERATE):
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE.write_text(json.dumps(cases, indent=2, ensure_ascii=False) + "\n")
    assert json.loads(FIXTURE.read_text()) == cases, f"run with {REGENERATE}=1 to regenerate"


@pytest.mark.parametrize("case", _cases(), ids=lambda case: str(case["name"]))
def test_engine_validation_gives_the_expected_issue_codes(case: dict[str, JsonValue]) -> None:
    assert _codes(case["workflow"]) == case["expected_issue_codes"]
