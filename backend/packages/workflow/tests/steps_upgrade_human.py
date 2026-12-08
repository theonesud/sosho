from pydantic import JsonValue

from backend.packages.workflow.domain.check import check_workflow, parse_workflow
from backend.packages.workflow.domain.nodes import AgentNode, HumanNode, Workflow
from backend.packages.workflow.domain.upgrade import upgrade
from backend.packages.workflow.library.resolver import LibraryResolver

TEXT: JsonValue = {"kind": "text"}
NUMBER: JsonValue = {"kind": "number"}


def _agent(node_id: str, prompt: str) -> JsonValue:
    settings: JsonValue = {"role": "r", "user_prompt": prompt}
    return {"id": node_id, "type": "agent", "title": node_id.capitalize(), "settings": settings}


def _wire(a: str, a_port: str, b: str, b_port: str) -> JsonValue:
    return {"from_node": a, "from_port": a_port, "to_node": b, "to_port": b_port}


SCHEMA_FOUR: JsonValue = {
    "schema": 4,
    "id": "w",
    "nodes": [
        {"id": "start", "type": "start", "settings": {"inputs": [{"name": "topic", "type": TEXT}]}},
        {
            "id": "ask",
            "type": "human",
            "title": "Ask",
            "settings": {
                "message": "Check {topic}",
                "allow_reject": False,
                "fields": [
                    {"name": "edit", "type": TEXT, "prefill": "topic"},
                    {"name": "count", "type": NUMBER},
                    {"name": "topic", "type": TEXT},
                    {"name": "loose", "type": TEXT, "prefill": "ghost"},
                ],
            },
        },
        _agent("use", "Use {edit} and {count}."),
        {"id": "end", "type": "end", "settings": {}},
    ],
    "wires": [
        _wire("start", "topic", "ask", "topic"),
        _wire("ask", "edit", "use", "edit"),
        _wire("ask", "count", "use", "count"),
        _wire("ask", "topic", "end", "topic"),
        _wire("ask", "loose", "end", "loose"),
        _wire("use", "use", "end", "use"),
    ],
}


def step_schema_five_drops_reject_and_turns_prefill_into_review_data() -> None:
    new = upgrade(SCHEMA_FOUR)
    assert upgrade(new) == new
    assert isinstance(new, dict)
    assert new["schema"] == 5
    parsed = parse_workflow(SCHEMA_FOUR)
    assert isinstance(parsed, Workflow)
    ask = next(n for n in parsed.nodes if isinstance(n, HumanNode))
    assert [(q.name, q.type.kind) for q in ask.settings.questions] == [
        ("count", "number"),
        ("topic_2", "text"),
        ("loose", "text"),
    ]
    assert "allow_reject" not in ask.settings.model_dump()
    wires = {(w.from_node, w.from_port, w.to_node, w.to_port) for w in parsed.wires}
    assert wires == {
        ("start", "topic", "ask", "topic"),
        ("ask", "topic", "use", "topic"),
        ("ask", "count", "use", "count"),
        ("ask", "topic_2", "end", "topic_2"),
        ("ask", "loose", "end", "loose"),
        ("use", "use", "end", "use"),
    }
    use = next(n for n in parsed.nodes if n.id == "use")
    assert isinstance(use, AgentNode)
    assert use.settings.user_prompt == "Use {topic} and {count}."
    problems = check_workflow(parsed, LibraryResolver()).problems
    assert [p for p in problems if p.code in ("renamed_wire", "broken_wire")] == []
