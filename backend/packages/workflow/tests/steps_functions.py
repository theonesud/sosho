import asyncio

from pydantic import JsonValue
from runner_support import (
    RESOLVER,
    build,
    convert,
    end_node,
    function,
    main_workflow,
    start_node,
    wire,
)

from backend.packages.workflow.domain.check import check_workflow
from backend.packages.workflow.domain.fit import fit_outputs
from backend.packages.workflow.domain.nodes import FunctionNode, FunctionSettings
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.domain.template import render_fixed_values, render_text
from backend.packages.workflow.domain.types import ListType, NumberType, TextType
from backend.packages.workflow.engine.executors import engine_executors
from backend.packages.workflow.engine.outcomes import problem_text
from backend.packages.workflow.engine.starts import start_run
from backend.packages.workflow.engine.step import execute_node
from backend.packages.workflow.library.registry import LIBRARY


def step_make_list_signature_and_values() -> None:
    node = function("pack", "make_list", {"item_type": {"kind": "number"}, "count": 3})
    wired = {"item1": NumberType(), "item2": NumberType()}
    signature = RESOLVER.function("make_list", {}, wired)
    assert signature is not None
    assert [p.name for p in signature.inputs] == ["item1", "item2", "item3"]
    assert signature.outputs[0].name == "list"
    assert signature.outputs[0].type == ListType(item=NumberType())
    bad = RESOLVER.function("make_list", {"item_type": {"kind": "nope"}})
    assert bad is not None
    assert bad.problems
    assert asyncio.run(
        engine_executors()["function"].run(node, {"item1": 1, "item2": 2, "item3": 3})
    ) == {"list": [1, 2, 3]}


def step_function_settings_come_from_the_wire_types() -> None:
    pack = FunctionNode(
        id="pack",
        settings=FunctionSettings(item="make_list", settings={}),
        inputs=[Port(name="item1", type=NumberType()), Port(name="item2", type=NumberType())],
    )
    run = engine_executors()["function"].run
    assert asyncio.run(run(pack, {"item1": 1, "item2": 2})) == {"list": [1, 2]}
    text_in = FunctionNode(
        id="conv",
        settings=FunctionSettings(item="convert_type", settings={}),
        inputs=[Port(name="value", type=TextType())],
    )
    assert asyncio.run(run(text_in, {"value": "4"})) == {"result": 4}
    wired = {"item1": TextType(), "item3": TextType()}
    signature = LIBRARY["make_list"].signature({}, wired)
    assert [(p.name, p.optional) for p in signature.inputs] == [
        ("item1", False),
        ("item2", False),
        ("item3", False),
        ("item4", True),
    ]
    assert signature.outputs[0].type == ListType(item=TextType())


def _pack(wired: dict[str, str]) -> list[tuple[str, str | None]]:
    nodes = [
        start_node(*(Port(name=name, type=NumberType()) for name in ("a", "b"))),
        function("pack", "make_list", {}),
        end_node(),
    ]
    wires = [wire("start", source, "pack", slot) for slot, source in wired.items()]
    wires.append(wire("pack", "list", "end", "list"))
    workflow = build("packed", nodes, wires)
    return [(p.code, p.port) for p in check_workflow(workflow, RESOLVER).problems]


def step_make_list_grows_by_wiring_and_skips_the_free_slot() -> None:
    assert _pack({"item1": "a"}) == []
    assert _pack({"item1": "a", "item2": "b"}) == []
    assert _pack({"item1": "a", "item3": "b"}) == [("missing_input", "item2")]
    pack = FunctionNode(
        id="pack",
        settings=FunctionSettings(item="make_list", settings={}),
        inputs=[Port(name=f"item{i}", type=NumberType()) for i in (1, 2, 3)],
    )
    run = engine_executors()["function"].run
    assert asyncio.run(run(pack, {"item1": 1, "item2": 2})) == {"list": [1, 2]}
    assert asyncio.run(run(pack, {"item1": 1, "item2": 2, "item3": 3})) == {"list": [1, 2, 3]}


def _join(settings: dict[str, JsonValue], items: JsonValue) -> JsonValue:
    node = function("joined", "join_list", settings)
    return asyncio.run(engine_executors()["function"].run(node, {"items": items}))


def step_join_list_uses_the_separator_and_a_newline_by_default() -> None:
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
    return asyncio.run(engine_executors()["function"].run(node, {"value": value}))


def step_convert_type_pairs_and_refused_pair() -> None:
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
    workflow.wires = [w for w in workflow.wires if w.to_node != "conv"]
    problems = [p for p in check_workflow(workflow, RESOLVER).problems if p.node == "conv"]
    assert any(p.code == "settings_invalid" and "cannot convert" in p.message for p in problems)


def step_render_fills_names_and_chained_fixed_values() -> None:
    assert render_text("{a} and {b} {gone}", {"a": "x", "b": 2.0}) == "x and 2 {gone}"
    values: dict[str, JsonValue] = {"a": "hi {b}", "b": "{c}!", "c": "yo", "d": "{d}"}
    assert render_fixed_values(values, {"a", "b", "d"}) == {
        "a": "hi yo!",
        "b": "yo!",
        "c": "yo",
        "d": "{d}",
    }
    assert render_fixed_values({"a": "{b}", "b": "{x}"}, {"a"}) == {"a": "{x}", "b": "{x}"}


def step_node_value_checks_name_the_node_and_port() -> None:
    node = convert("conv", "text", "number")
    build("w", [node], [])
    wrong_input = asyncio.run(execute_node("r", node, {"value": 5}, 1))
    assert wrong_input.status == "failed"
    assert wrong_input.error is not None
    assert "Node conv" in wrong_input.error
    assert "value" in wrong_input.error
    assert wrong_input.outputs == {}
    kept, problems = fit_outputs(node.outputs, {"result": "not a number"})
    assert [p.port for p in problems] == ["result"]
    assert "result" in problems[0].message
    assert kept == {"result": "not a number"}
    text = problem_text(node, "output", problems)
    assert text.startswith("Node conv: output value is wrong.")
    assert "result" in text


def step_start_run_refuses_problems_and_bad_inputs() -> None:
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
