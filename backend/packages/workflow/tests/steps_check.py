from collections.abc import Callable
from typing import get_args

from pydantic import JsonValue
from workflow_support import TEXT, make_resolver, make_workflow

from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.check import check_workflow, parse_workflow
from backend.packages.workflow.domain.derive import Derived, derive_ports, placeholder_names
from backend.packages.workflow.domain.derived import Feed
from backend.packages.workflow.domain.kinds import KINDS
from backend.packages.workflow.domain.load import load_workflow, stored_form
from backend.packages.workflow.domain.nodes import (
    AgentNode,
    EndNode,
    EndSettings,
    FunctionNode,
    HumanNode,
    HumanQuestion,
    HumanSettings,
    NodeType,
    ScheduleMethod,
    StartNode,
    WebhookMethod,
    Wire,
    Workflow,
    WorkflowNode,
    WorkflowSettings,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem, ProblemCode
from backend.packages.workflow.domain.sources import value_source
from backend.packages.workflow.domain.types import YesNoType
from backend.packages.workflow.domain.upgrade import upgrade
from backend.packages.workflow.library.resolver import InMemoryResolver

Mutate = Callable[[Workflow, InMemoryResolver], None]


def _node[T](workflow: Workflow, node_id: str, kind: type[T]) -> T:
    node = next(n for n in workflow.nodes if n.id == node_id)
    assert isinstance(node, kind)
    return node


def _bad_default(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "start", StartNode).settings.inputs[0].default = 5


def _bad_schedule(w: Workflow, _r: InMemoryResolver) -> None:
    start = _node(w, "start", StartNode)
    start.settings.method = ScheduleMethod(every="cron", cron="every day")


def _six_field_schedule(w: Workflow, _r: InMemoryResolver) -> None:
    start = _node(w, "start", StartNode)
    start.settings.method = ScheduleMethod(every="cron", cron="0 30 4 * * *")


def _unknown_function(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "up", FunctionNode).settings.item = "nope"


def _unknown_workflow(w: Workflow, _r: InMemoryResolver) -> None:
    w.nodes.append(WorkflowNode(id="sub", settings=WorkflowSettings(workflow_id="x", version=1)))


def _broken_wire(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires[0] = Wire(from_node="start", from_port="gone", to_node="writer", to_port="topic")


def _broken_node(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires.append(Wire(from_node="ghost", from_port="a", to_node="end", to_port="result"))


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


def _same_name(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "up", FunctionNode).title = "Writer"
    _node(w, "writer", AgentNode).title = "writer"


def _renamed_wire(w: Workflow, _r: InMemoryResolver) -> None:
    w.wires[2] = Wire(from_node="up", from_port="result", to_node="end", to_port="title")


def _hook_conflict(w: Workflow, _r: InMemoryResolver) -> None:
    _node(w, "start", StartNode).settings.method = WebhookMethod(path="incoming")


CASES: list[tuple[ProblemCode, Mutate, str | None]] = [
    ("settings_invalid", _bad_default, "start"),
    ("settings_invalid", _bad_schedule, "start"),
    ("settings_invalid", _six_field_schedule, "start"),
    ("unknown_function", _unknown_function, "up"),
    ("unknown_workflow", _unknown_workflow, "sub"),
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
    ("duplicate_name", _same_name, "up"),
    ("renamed_wire", _renamed_wire, "end"),
]


def step_every_problem_code_is_covered() -> None:
    assert {code for code, _, _ in CASES} == set(get_args(ProblemCode))


def check_reports_problem_code(code: ProblemCode, mutate: Mutate, node: str | None) -> None:
    workflow, resolver = make_workflow(), make_resolver()
    assert check_workflow(workflow, resolver, TAKEN_HOOKS).problems == []
    mutate(workflow, resolver)
    found = [p for p in check_workflow(workflow, resolver, TAKEN_HOOKS).problems if p.code == code]
    assert found
    assert all(p.message for p in found)
    if node is not None:
        assert node in {p.node for p in found}
    else:
        assert all(p.wire is not None or p.node is None for p in found)


def step_check_reports_each_problem_code() -> None:
    for code, mutate, node in CASES:
        check_reports_problem_code(code, mutate, node)


def step_placeholders_create_one_text_input_each_and_follow_fixed_text() -> None:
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


def step_human_node_ports_workflow_node_ports_and_conflicts() -> None:
    human = HumanNode(
        id="h",
        settings=HumanSettings(
            message="Review {draft}",
            questions=[HumanQuestion(name="ok", type=YesNoType())],
        ),
    )
    derived = derive_ports(human, make_resolver())
    assert isinstance(derived, Derived)
    assert [p.name for p in derived.inputs] == ["draft"]
    assert [p.name for p in derived.outputs] == ["ok"]
    wire_ok = Wire(from_node="s", from_port="ok", to_node="h", to_port="ok")
    clashed = derive_ports(human, make_resolver(), [Feed(wire_ok, YesNoType())])
    assert isinstance(clashed, Derived)
    assert clashed.conflicts == ["question ok has the name of an input"]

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
    assert check_workflow(outer, resolver).problems == []


def step_parse_workflow_turns_bad_data_into_problems() -> None:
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


CATALOGS = Catalogs(roles=frozenset({"local-uncensored"}), skills=frozenset({"data-lab"}))


def _of(workflow: Workflow, code: ProblemCode) -> list[Problem]:
    result = check_workflow(workflow, make_resolver(), None, CATALOGS)
    return [p for p in result.problems if p.code == code]


def step_problems_carry_field_severity_and_the_derived_ports() -> None:
    workflow = make_workflow()
    result = check_workflow(workflow, make_resolver(), None, CATALOGS)
    assert result.problems == []
    assert set(result.derived) == {"start", "writer", "up", "end"}
    assert [p.name for p in result.derived["writer"].inputs] == ["topic"]

    workflow.wires.pop(0)
    (missing,) = _of(workflow, "missing_input")
    assert (missing.node, missing.port, missing.severity) == ("writer", "topic", "missing")

    start = _node(workflow, "start", StartNode)
    start.settings.inputs[0].default = "x"
    start.settings.method = ScheduleMethod(every="cron", cron="61 25 * * *")
    found = _of(workflow, "settings_invalid")
    assert {p.field for p in found} == {("settings", "method", "cron")}
    assert all(p.severity == "error" and p.node == "start" for p in found)
    assert len(found) == 1
    for cron in ("*/15 9-17 1,15 jan-jun mon-fri", "0 0 * * 7", "5 4 * * sun"):
        start.settings.method = ScheduleMethod(every="cron", cron=cron)
        assert _of(workflow, "settings_invalid") == []
    for cron in ("*/0 * * * *", "* * 0 * *", "* * * 13 *", "a * * * *"):
        start.settings.method = ScheduleMethod(every="cron", cron=cron)
        assert _of(workflow, "settings_invalid"), cron

    agent = _node(workflow, "writer", AgentNode)
    agent.settings.role = "ghost"
    agent.settings.skills = ["data-lab", "nope"]
    found = _of(workflow, "settings_invalid")
    assert {p.field for p in found if p.node == "writer"} == {
        ("settings", "role"),
        ("settings", "skills", 1),
    }

    agent.settings.role = "embed"
    agent.settings.skills = []
    hidden = Catalogs(
        roles=frozenset({"local-uncensored", "embed"}),
        skills=CATALOGS.skills,
        hidden_roles=frozenset({"embed"}),
    )
    refused = check_workflow(workflow, make_resolver(), None, hidden).problems
    assert [
        (p.code, p.node, p.field)
        for p in refused
        if p.code == "settings_invalid" and p.node == "writer"
    ] == [("settings_invalid", "writer", ("settings", "role"))]
    agent.settings.role = "local-uncensored"
    fixed = check_workflow(workflow, make_resolver(), None, hidden).problems
    assert [p for p in fixed if p.node == "writer" and p.code == "settings_invalid"] == []

    data = make_workflow().model_dump(mode="json")
    data["nodes"][1]["settings"]["role"] = ""
    data["wires"][0]["from_node"] = 5
    problems = parse_workflow(data)
    assert isinstance(problems, list)
    by_node = {p.node: p.field for p in problems}
    assert by_node["writer"] == ("settings", "role")
    assert by_node[None] == ("wires", 0, "from_node")
    assert all(KINDS[kind].open for kind in ("agent", "human", "end"))
    assert not any(KINDS[kind].open for kind in ("start", "function", "workflow"))
    assert set(KINDS) == set(get_args(NodeType))


def step_value_source_names_the_four_input_states() -> None:
    wire = Wire(from_node="a", from_port="x", to_node="b", to_port="p")
    plain = Port(name="p", type=TEXT)
    with_default = Port(name="p", type=TEXT, default="d")
    assert value_source(plain, wire, {"p": "v"}) == "wired"
    assert value_source(plain, None, {"p": "v"}) == "typed"
    assert value_source(with_default, None, {}) == "default"
    assert value_source(plain, None, {}) == "missing"


def step_upgrade_chains_schema_one_to_schema_three_and_keeps_schema_three() -> None:
    port: JsonValue = {"name": "t", "type": {"kind": "text"}, "required": False, "default": "x"}
    old: JsonValue = {
        "id": "w",
        "nodes": [
            {
                "id": "start",
                "type": "start",
                "inputs": [port],
                "outputs": [port],
                "settings": {"inputs": [port]},
            },
            {"id": "a", "type": "agent", "settings": {"role": "r", "prompt_base": "b"}},
        ],
        "wires": [],
    }
    new = upgrade(old)
    assert isinstance(new, dict)
    assert new["schema"] == 5
    nodes = new["nodes"]
    assert isinstance(nodes, list)
    assert nodes[0] == {
        "id": "start",
        "type": "start",
        "settings": {"inputs": [{"name": "t", "type": {"kind": "text"}, "default": "x"}]},
    }
    assert nodes[1] == {"id": "a", "type": "agent", "settings": {"role": "r"}}
    assert upgrade({"schema": 2, "id": "w", "nodes": [], "wires": []}) == {
        "schema": 5,
        "id": "w",
        "nodes": [],
        "wires": [],
    }
    assert upgrade(new) == new
    assert upgrade(5) == 5
    future: JsonValue = {"schema": 9, "id": "w", "nodes": [{"inputs": []}]}
    assert upgrade(future) == future
    problems = parse_workflow(future)
    assert isinstance(problems, list)
    assert [(p.code, p.field) for p in problems] == [("settings_invalid", ("schema",))]
    loaded = load_workflow(old, make_resolver())
    assert isinstance(loaded, Workflow)
    assert [p.name for p in loaded.nodes[0].outputs] == ["t"]
    document = stored_form(loaded)
    assert isinstance(document, dict)
    assert document["schema"] == 5
    kept = document["nodes"]
    assert isinstance(kept, list)
    assert all(isinstance(n, dict) and "inputs" not in n and "outputs" not in n for n in kept)
