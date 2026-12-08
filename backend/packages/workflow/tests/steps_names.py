from pydantic import JsonValue
from runner_support import build, end_node, start_node, wire

from backend.packages.workflow.domain.check import check_workflow, parse_workflow
from backend.packages.workflow.domain.names import data_name
from backend.packages.workflow.domain.nodes import AgentNode, AgentSettings, HumanNode, Workflow
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.rename import rename_node
from backend.packages.workflow.domain.signatures import WorkflowSignature
from backend.packages.workflow.domain.types import TextType
from backend.packages.workflow.domain.upgrade import upgrade
from backend.packages.workflow.host.agent.prompts import render_prompts
from backend.packages.workflow.library.resolver import LibraryResolver

TEXT = TextType()


def agent(node_id: str, title: str, prompt: str) -> AgentNode:
    settings = AgentSettings(role="main", user_prompt=prompt)
    return AgentNode(id=node_id, title=title, settings=settings)


def research_workflow(to_port: str = "research") -> Workflow:
    nodes = [
        start_node(Port(name="topic", type=TEXT)),
        agent("research", "Research", "Research {topic}."),
        end_node(),
    ]
    wires = [
        wire("start", "topic", "research", "topic"),
        wire("research", "research", "end", to_port),
    ]
    return build("names", nodes, wires)


def step_data_name_turns_a_title_into_an_identifier() -> None:
    assert data_name("Review report", "agent") == "review_report"
    assert data_name("  Tom & Jerry!! ", "agent") == "tom_jerry"
    assert data_name("3D scene", "agent") == "n3d_scene"
    assert data_name("", "human") == "human"
    assert data_name("???", "end") == "end"
    assert data_name("x" * 100, "agent") == "x" * 64


def step_the_agent_and_the_end_take_the_name_of_the_source() -> None:
    workflow = research_workflow()
    result = check_workflow(workflow, LibraryResolver())
    assert result.problems == []
    assert [p.name for p in result.derived["research"].outputs] == ["research"]
    assert [p.name for p in result.derived["research"].inputs] == ["topic"]
    assert [p.name for p in result.derived["end"].inputs] == ["research"]
    assert [p.name for p in result.derived["end"].outputs] == ["research"]
    fields = WorkflowSignature(list(result.derived["start"].outputs), result.derived["end"].outputs)
    assert [p.name for p in fields.outputs] == ["research"]


def step_a_wire_into_an_open_node_cannot_rename_data() -> None:
    problems = check_workflow(research_workflow("answer"), LibraryResolver()).problems
    renamed = [p for p in problems if p.code == "renamed_wire"]
    assert [(p.node, p.port) for p in renamed] == [("end", "answer")]
    assert "research" in renamed[0].message


def step_node_names_are_unique() -> None:
    workflow = research_workflow()
    workflow.nodes.insert(2, agent("other", "research", "Again {topic}."))
    workflow.wires.append(wire("start", "topic", "other", "topic"))
    found = [
        p
        for p in check_workflow(workflow, LibraryResolver()).problems
        if p.code == "duplicate_name"
    ]
    assert [(p.node, p.field, p.severity) for p in found] == [("other", ("title",), "error")]


def step_wired_inputs_that_no_prompt_names_are_appended_to_the_user_prompt() -> None:
    node = agent("a", "Write", "Write about {topic}.")
    node.inputs = [Port(name="topic", type=TEXT), Port(name="notes", type=TEXT)]
    values: dict[str, JsonValue] = {"topic": "tea", "notes": "two lines"}
    system, user = render_prompts(node, values)
    assert (system, user) == ("", "Write about tea.\n\nnotes\ntwo lines")


OLD: JsonValue = {
    "id": "w",
    "nodes": [
        {"id": "start", "type": "start", "settings": {"inputs": []}},
        {"id": "scan", "type": "agent", "title": "Scan", "settings": {"role": "r"}},
        {"id": "scan2", "type": "agent", "title": "Scan", "settings": {"role": "r"}},
        {
            "id": "ask",
            "type": "human",
            "title": "Ask",
            "fixed": {"scan_results": "keep", "scan": "x"},
            "settings": {
                "message": "See {scan_results}",
                "fields": [{"name": "f", "type": {"kind": "text"}, "prefill": "scan_results"}],
            },
        },
        {
            "id": "report",
            "type": "agent",
            "title": "Report",
            "settings": {"role": "r", "user_prompt": "Use {scan_results} and {scan}."},
        },
        {
            "id": "end",
            "type": "end",
            "settings": {"outputs": [{"name": "final", "type": {"kind": "text"}}]},
        },
    ],
    "wires": [
        {
            "from_node": "scan",
            "from_port": "answer",
            "to_node": "report",
            "to_port": "scan_results",
        },
        {"from_node": "scan2", "from_port": "answer", "to_node": "report", "to_port": "scan"},
        {"from_node": "scan", "from_port": "answer", "to_node": "ask", "to_port": "scan_results"},
        {"from_node": "report", "from_port": "answer", "to_node": "end", "to_port": "final"},
    ],
}


def step_upgrade_renames_answer_and_downstream_references() -> None:
    new = upgrade(OLD)
    assert upgrade(new) == new
    parsed = parse_workflow(OLD)
    assert isinstance(parsed, Workflow)
    nodes = {n.id: n for n in parsed.nodes}
    assert nodes["scan2"].title == "Scan 2"
    report, ask = nodes["report"], nodes["ask"]
    assert isinstance(report, AgentNode)
    assert report.settings.user_prompt == "Use {scan} and {scan_2}."
    assert isinstance(ask, HumanNode)
    assert ask.settings.message == "See {scan_2}"
    assert [f.prefill for f in ask.settings.fields] == ["scan_2"]
    assert ask.fixed == {"scan_2": "keep", "scan": "x"}
    wires = {(w.from_node, w.from_port, w.to_node, w.to_port) for w in parsed.wires}
    assert wires == {
        ("scan", "scan", "report", "scan"),
        ("scan2", "scan_2", "report", "scan_2"),
        ("scan", "scan", "ask", "scan_2"),
        ("report", "report", "end", "report"),
    }


def step_upgrade_of_schema_one_with_answer_and_scan_results_is_clean() -> None:
    old: JsonValue = {
        "id": "w",
        "nodes": [
            {"id": "start", "type": "start", "settings": {"inputs": []}},
            {
                "id": "a",
                "type": "agent",
                "title": "Scan",
                "settings": {"role": "r", "user_prompt": "go"},
            },
            {
                "id": "b",
                "type": "agent",
                "title": "Report",
                "fixed": {"scan_results": "typed"},
                "settings": {"role": "r", "user_prompt": "Sum {scan_results}."},
            },
            {"id": "end", "type": "end", "settings": {"outputs": []}},
        ],
        "wires": [
            {"from_node": "a", "from_port": "answer", "to_node": "b", "to_port": "scan_results"},
            {"from_node": "b", "from_port": "answer", "to_node": "end", "to_port": "answer"},
        ],
    }
    parsed = parse_workflow(old)
    assert isinstance(parsed, Workflow)
    b = next(n for n in parsed.nodes if n.id == "b")
    assert isinstance(b, AgentNode)
    assert b.settings.user_prompt == "Sum {scan}."
    assert b.fixed == {"scan": "typed"}
    assert [(w.from_port, w.to_port) for w in parsed.wires] == [
        ("scan", "scan"),
        ("report", "report"),
    ]


def step_rename_node_rewrites_every_downstream_reference() -> None:
    workflow = research_workflow()
    summary = agent("summary", "Summary", "Short: {research}")
    workflow.nodes.insert(2, summary)
    workflow.wires.append(wire("research", "research", "summary", "research"))
    renamed = rename_node(workflow, "research", "Deep dive")
    assert isinstance(renamed, Workflow)
    node = next(n for n in renamed.nodes if n.id == "summary")
    assert isinstance(node, AgentNode)
    assert node.settings.user_prompt == "Short: {deep_dive}"
    ports = {(w.from_port, w.to_port) for w in renamed.wires if w.from_node == "research"}
    assert ports == {("deep_dive", "deep_dive")}
    assert next(n for n in renamed.nodes if n.id == "research").title == "Deep dive"
    taken = rename_node(workflow, "research", "summary")
    assert isinstance(taken, Problem)
    assert (taken.code, taken.field) == ("duplicate_name", ("title",))
    plain = rename_node(workflow, "research", "RESEARCH")
    assert isinstance(plain, Workflow)
    assert [(w.from_port, w.to_port) for w in plain.wires if w.from_node == "research"] == [
        ("research", "research")
    ] * 2
    missing = rename_node(workflow, "nope", "x")
    assert isinstance(missing, Problem)
