from collections.abc import Callable
from typing import get_args

import pytest
from flow_support import TEXT, make_resolver, make_workflow
from sosho_flow import (
    AgentNode,
    EndNode,
    EndSettings,
    FunctionNode,
    HumanField,
    HumanNode,
    HumanSettings,
    InMemoryResolver,
    Port,
    Problem,
    ProblemCode,
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Wire,
    Workflow,
    WorkflowNode,
    WorkflowSettings,
    YesNoType,
    check_workflow,
    derive_ports,
    parse_workflow,
    placeholder_names,
)
from sosho_flow.derive import Derived

Mutate = Callable[[Workflow, InMemoryResolver], None]


def _node[T](workflow: Workflow, node_id: str, kind: type[T]) -> T:
    node = next(n for n in workflow.nodes if n.id == node_id)
    assert isinstance(node, kind)
    return node


def _bad_default(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "start", StartNode).settings.inputs[0].default = 5


def _bad_schedule(w: Workflow, _r: InMemoryResolver) -> None:
    start = _node(w, "start", StartNode)
    start.settings.method = ScheduleMethod(cron="every day")


def _six_field_schedule(w: Workflow, _r: InMemoryResolver) -> None:
    start = _node(w, "start", StartNode)
    start.settings.method = ScheduleMethod(cron="0 30 4 * * *", values={"topic": "dawn"})


def _unknown_function(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "up", FunctionNode).settings.item = "nope"


def _unknown_workflow(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes.append(WorkflowNode(id="sub", settings=WorkflowSettings(workflow_id="x", version=1)))


def _stale_ports(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "writer", AgentNode).settings.user_prompt += " {extra}"


def _broken_wire(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires[0] = Wire(from_node="start", from_port="gone", to_node="writer", to_port="topic")


def _broken_node(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires.append(Wire(from_node="ghost", from_port="a", to_node="end", to_port="title"))


def _type_mismatch(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires[1] = Wire(from_node="writer", from_port="result.count", to_node="up", to_port="text")


def _two_wires(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires.append(w.wires[2])


def _cycle(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires.append(Wire(from_node="up", from_port="result", to_node="up", to_port="text"))


def _missing_input(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires.pop(0)


def _bad_fixed(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "writer", AgentNode).fixed = {"topic": 5, "nothing": "x"}


def _wired_and_fixed(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "writer", AgentNode).fixed = {"topic": "x"}


def _no_start(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes = [n for n in w.nodes if n.id != "start"]


def _two_ends(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes.append(EndNode(id="end2", settings=EndSettings()))


def _self_workflow(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes.append(WorkflowNode(id="s", settings=WorkflowSettings(workflow_id="base", version=1)))


def _indirect_workflow(w: Workflow, r: InMemoryResolver) -> None:
    inner = Workflow(id="mid", nodes=list(w.nodes[:1]))
    inner.nodes.append(
        WorkflowNode(id="b", settings=WorkflowSettings(workflow_id="base", version=1))
    )
    r.add_workflow(inner, 1)
    w.nodes.append(WorkflowNode(id="m", settings=WorkflowSettings(workflow_id="mid", version=1)))


def _decision(w: Workflow, _r: InMemoryResolver) -> None:
    agent = _node(w, "writer", AgentNode)
    agent.settings.role = "decision"
    agent.settings.output_fields = []


def _duplicate(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes.append(w.nodes[2].model_copy(deep=True))


TAKEN_HOOKS = {"incoming": "other"}


def _hook_conflict(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "start", StartNode).settings.method = WebhookMethod(path="incoming")


CASES: list[tuple[ProblemCode, Mutate, str | None]] = [
    ("settings_invalid", _bad_default, "start"),
    ("settings_invalid", _bad_schedule, "start"),
    ("settings_invalid", _six_field_schedule, "start"),
    ("unknown_function", _unknown_function, "up"),
    ("unknown_workflow", _unknown_workflow, "sub"),
    ("ports_out_of_date", _stale_ports, "writer"),
    ("broken_wire", _broken_wire, None),
    ("broken_wire", _broken_node, None),
    ("type_mismatch", _type_mismatch, None),
    ("multiple_wires", _two_wires, "end"),
    ("cycle", _cycle, "up"),
    ("missing_input", _missing_input, "writer"),
    ("bad_fixed_value", _bad_fixed, "writer"),
    ("wired_and_fixed", _wired_and_fixed, "writer"),
    ("start_count", _no_start, None),
    ("end_count", _two_ends, None),
    ("workflow_cycle", _self_workflow, "s"),
    ("workflow_cycle", _indirect_workflow, "m"),
    ("decision_needs_outputs", _decision, "writer"),
    ("duplicate_node", _duplicate, "up"),
    ("webhook_conflict", _hook_conflict, "start"),
]


def test_every_problem_code_is_covered() -> None:
    assert {code for code, _, _ in CASES} == set(get_args(ProblemCode))


@pytest.mark.parametrize(("code", "mutate", "node"), CASES)
def test_check_reports_each_problem_code(
    code: ProblemCode, mutate: Mutate, node: str | None
) -> None:
    workflow, resolver = make_workflow(), make_resolver()
    assert check_workflow(workflow, resolver, TAKEN_HOOKS) == []
    mutate(workflow, resolver)
    found = [p for p in check_workflow(workflow, resolver, TAKEN_HOOKS) if p.code == code]
    assert found
    assert all(p.message for p in found)
    if node is not None:
        assert node in {p.node for p in found}
    else:
        assert all(p.wire is not None or p.node is None for p in found)


def test_placeholders_create_one_text_input_each_and_follow_fixed_text() -> None:
    assert placeholder_names("{a} {b} {a} {1x} {}") == ["a", "b"]
    workflow = make_workflow()
    writer = _node(workflow, "writer", AgentNode)
    writer.settings.system_prompt = "You are {persona}"
    writer.settings.user_prompt = "{topic} then {topic}"
    writer.fixed = {"persona": "a {tone} poet"}
    derived = derive_ports(writer, make_resolver())
    assert isinstance(derived, Derived)
    assert [(p.name, p.type) for p in derived.inputs] == [
        ("persona", TEXT),
        ("topic", TEXT),
        ("tone", TEXT),
    ]
    writer.settings.user_prompt = "{persona} {n}"
    writer.fixed = {"n": "{persona}"}
    other = derive_ports(writer, make_resolver())
    assert isinstance(other, Derived)
    assert [p.name for p in other.inputs] == ["persona", "n"]


def test_function_template_settings_create_inputs_but_code_does_not() -> None:
    workflow, resolver = make_workflow(), make_resolver()
    up = _node(workflow, "up", FunctionNode)
    up.settings.settings = {"template": "Shout {who}", "code": 'f"{x}"', "n": 3}
    derived = derive_ports(up, resolver)
    assert isinstance(derived, Derived)
    assert [p.name for p in derived.inputs] == ["text", "who"]


def test_human_node_ports_workflow_node_ports_and_conflicts() -> None:
    human = HumanNode(
        id="h",
        settings=HumanSettings(
            message="Review {draft}",
            fields=[HumanField(name="ok", type=YesNoType(), prefill="flag")],
        ),
    )
    derived = derive_ports(human, make_resolver())
    assert isinstance(derived, Derived)
    assert [p.name for p in derived.inputs] == ["flag", "draft"]
    assert [p.name for p in derived.outputs] == ["ok"]
    clash = human.model_copy(update={"fixed": {"draft": "{flag}"}})
    clashed = derive_ports(clash, make_resolver())
    assert isinstance(clashed, Derived)
    assert clashed.conflicts

    resolver = make_resolver()
    resolver.add_workflow(make_workflow(), 1)
    outer = Workflow(
        id="outer",
        nodes=[
            StartNode(
                id="s",
                settings=_node(make_workflow(), "start", StartNode).settings,
                outputs=[Port(name="topic", type=TEXT)],
            ),
            WorkflowNode(
                id="sub",
                settings=WorkflowSettings(workflow_id="base", version=1),
                inputs=[Port(name="topic", type=TEXT)],
                outputs=[Port(name="title", type=TEXT)],
            ),
        ],
        wires=[Wire(from_node="s", from_port="topic", to_node="sub", to_port="topic")],
    )
    assert check_workflow(outer, resolver) == []


def test_parse_workflow_turns_bad_data_into_problems() -> None:
    data = make_workflow().model_dump(mode="json")
    assert isinstance(parse_workflow(data), Workflow)
    data["nodes"][0]["settings"]["inputs"].append({"name": "bad name", "type": {"kind": "text"}})
    data["nodes"][1]["type"] = "router"
    problems = parse_workflow(data)
    assert isinstance(problems, list)
    assert problems
    assert all(isinstance(p, Problem) and p.code == "settings_invalid" for p in problems)
    dup = make_workflow().model_dump(mode="json")
    dup["nodes"][0]["settings"]["inputs"] *= 2
    assert isinstance(parse_workflow(dup), list)


def test_prompt_base_round_trips_and_creates_no_input() -> None:
    workflow = make_workflow()
    writer = _node(workflow, "writer", AgentNode)
    writer.settings.system_prompt = "You are calm."
    writer.settings.prompt_base = "Calm {persona}"
    before = derive_ports(writer, make_resolver())
    again = parse_workflow(workflow.model_dump(mode="json"))
    assert isinstance(again, Workflow)
    copy = _node(again, "writer", AgentNode)
    assert copy.settings.prompt_base == "Calm {persona}"
    after = derive_ports(copy, make_resolver())
    assert isinstance(before, Derived)
    assert isinstance(after, Derived)
    assert [p.name for p in after.inputs] == [p.name for p in before.inputs]
    assert "persona" not in [p.name for p in after.inputs]
