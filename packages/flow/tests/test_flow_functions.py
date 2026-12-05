import asyncio

import pytest
from pydantic import JsonValue
from runner_support import (
    RESOLVER,
    build,
    convert,
    function,
    main_workflow,
    wire,
)
from sosho_flow import (
    EXECUTORS,
    AgentNode,
    AgentSettings,
    FunctionNode,
    FunctionSignature,
    ListType,
    NumberType,
    Port,
    Refusal,
    TextType,
    check_workflow,
    render_text,
    start_run,
)
from sosho_flow.functions import LIBRARY
from sosho_flow.node_run import execute_node
from sosho_flow.render import render_fixed_values


def test_make_list_signature_and_values() -> None:
    node = function("pack", "make_list", {"item_type": {"kind": "number"}, "count": 3})
    signature = RESOLVER.function("make_list", {"item_type": {"kind": "number"}, "count": 3})
    assert signature is not None
    assert [p.name for p in signature.inputs] == ["item1", "item2", "item3"]
    assert signature.outputs[0].name == "list"
    assert signature.outputs[0].type == ListType(item=NumberType())
    bad = RESOLVER.function("make_list", {"count": 0})
    assert bad is not None
    assert bad.problems
    assert asyncio.run(EXECUTORS["function"].run(node, {"item1": 1, "item2": 2, "item3": 3})) == {
        "list": [1, 2, 3]
    }


def _join(settings: dict[str, JsonValue], items: JsonValue) -> JsonValue:
    node = function("joined", "join_list", settings)
    return asyncio.run(EXECUTORS["function"].run(node, {"items": items}))


def test_join_list_uses_the_separator_and_a_newline_by_default() -> None:
    assert _join({}, ["a", "b", "c"]) == {"text": "a\nb\nc"}
    assert _join({"separator": ", "}, ["a", "b"]) == {"text": "a, b"}
    assert _join({"separator": "-"}, ["only"]) == {"text": "only"}
    assert _join({}, []) == {"text": ""}
    signature = RESOLVER.function("join_list", {})
    assert signature is not None
    assert [(p.name, p.type) for p in signature.inputs] == [("items", ListType(item=TextType()))]
    assert [(p.name, p.type) for p in signature.outputs] == [("text", TextType())]
    bad = RESOLVER.function("join_list", {"separator": 3})
    assert bad is not None
    assert bad.problems
    assert "join_list" in LIBRARY


def _convert(source: str, target: str, value: JsonValue) -> JsonValue:
    node = convert("c", source, target)
    return asyncio.run(EXECUTORS["function"].run(node, {"value": value}))


def test_convert_type_pairs_and_refused_pair() -> None:
    assert _convert("text", "number", " 2.5 ") == {"result": 2.5}
    assert _convert("text", "number", "7") == {"result": 7}
    assert _convert("number", "text", 7.0) == {"result": "7"}
    assert _convert("yes_no", "text", True) == {"result": "yes"}
    signature = RESOLVER.function("convert_type", {"source": "number", "target": "text"})
    assert signature is not None
    assert signature.inputs[0].type == NumberType()
    workflow = main_workflow()
    node = next(n for n in workflow.nodes if n.id == "conv")
    assert isinstance(node, FunctionNode)
    node.settings.settings = {"source": "text", "target": "yes_no"}
    problems = [p for p in check_workflow(workflow, RESOLVER) if p.node == "conv"]
    assert any(p.code == "settings_invalid" and "cannot convert" in p.message for p in problems)


def test_render_fills_names_and_chained_fixed_values() -> None:
    assert render_text("{a} and {b} {gone}", {"a": "x", "b": 2.0}) == "x and 2 {gone}"
    values: dict[str, JsonValue] = {"a": "hi {b}", "b": "{c}!", "c": "yo", "d": "{d}"}
    assert render_fixed_values(values, {"a", "b", "d"}) == {
        "a": "hi yo!",
        "b": "yo!",
        "c": "yo",
        "d": "{d}",
    }
    assert render_fixed_values({"a": "{b}", "b": "{x}"}, {"a"}) == {"a": "{x}", "b": "{x}"}


def test_node_value_checks_name_the_node_and_port(monkeypatch: pytest.MonkeyPatch) -> None:
    node = convert("conv", "text", "number")
    build("w", [node], [])
    wrong_input = asyncio.run(execute_node("r", node, {"value": 5}, 1))
    assert wrong_input.status == "failed"
    assert wrong_input.error is not None
    assert "Node conv" in wrong_input.error
    assert "value" in wrong_input.error
    assert wrong_input.outputs == {}

    class WrongOutput:
        async def run(self, node: object, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
            del node, inputs
            return {"result": "not a number"}

    monkeypatch.setitem(EXECUTORS, "function", WrongOutput())
    wrong_output = asyncio.run(execute_node("r", node, {"value": "5"}, 1))
    assert wrong_output.status == "failed"
    assert wrong_output.error is not None
    assert "Node conv" in wrong_output.error
    assert "result" in wrong_output.error


def test_agent_node_fails_clearly_outside_the_host_worker() -> None:
    node = AgentNode(id="ask", settings=AgentSettings(role="decision"))
    record = asyncio.run(execute_node("r", node, {}, 1))
    assert record.status == "failed"
    assert record.error == "Node ask: Agent nodes run only in the flow host worker."


def test_start_run_refuses_problems_and_bad_inputs() -> None:
    broken = main_workflow()
    broken.wires.append(wire("start", "topic", "pack", "item1"))
    refused = asyncio.run(start_run(broken, 1, {}, RESOLVER))
    assert isinstance(refused, Refusal)
    assert {p.code for p in refused.problems} >= {"multiple_wires"}

    good = main_workflow()
    wrong: dict[str, JsonValue] = {"person": {"name": "Ada", "age": "old"}, "extra": 1}
    refused = asyncio.run(start_run(good, 1, wrong, RESOLVER))
    assert isinstance(refused, Refusal)
    assert {p.port for p in refused.inputs} == {"person", "topic", "extra"}


class Echo:
    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        del settings
        return FunctionSignature(
            [Port(name="who", type=TextType())], [], template_settings=["text"]
        )

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        del inputs
        return {"out": settings["text"]}


def test_function_template_settings_are_rendered_with_input_values(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setitem(LIBRARY, "echo", Echo())
    node = function("e", "echo", {"text": "Hi {who}"})
    found = asyncio.run(EXECUTORS["function"].run(node, {"who": "Ada"}))
    assert found == {"out": "Hi Ada"}
