import pytest
from sosho_flow import (
    ChoiceType,
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
    YesNoType,
)
from sosho_flow.code_parse import CodeParse, parse_code

TEXT, NUMBER, YES_NO = TextType(), NumberType(), YesNoType()
PERSON = ObjectType(
    fields=[
        NamedType(name="n", type=TEXT),
        NamedType(name="m", type=ListType(item=ListType(item=NUMBER))),
    ]
)
EVERY_TYPE = (
    "from typing import Literal, TypedDict\n"
    "class P(TypedDict):\n    n: str\n    m: list[list[int]]\n"
    "def f(a: str, b: int, c: float, d: bool, e: Literal['x', 'y'], g: list[P], h: P) -> P:\n"
    "    return h\n"
)
HELPERS = """
from typing import TypedDict

class Person(TypedDict):
    name: str

class Result(TypedDict):
    total: float
    who: Person

def _helper(x):
    return x

def go(a: int, who: Person, tag: str = "x") -> Result:
    return {"total": 1.0, "who": who}
"""
ONE = "\n    return 1\n"
EXPECTED_NUMBER = (
    "Parameter a: the default does not match the type hint. Parameter a: expected a finite number"
)
LITERAL = "from typing import Literal\ndef f(a: Literal[{}]) -> int:" + ONE
TYPED = "from typing import TypedDict\nclass T(TypedDict):\n    {}\ndef f(a: T) -> int:" + ONE


def parse(code: str) -> CodeParse:
    return parse_code(code)


def test_parser_maps_every_type_and_nests() -> None:
    parsed = parse(EVERY_TYPE)
    assert parsed.problems == []
    assert {p.name: p.type for p in parsed.inputs} == {
        "a": TEXT,
        "b": NUMBER,
        "c": NUMBER,
        "d": YES_NO,
        "e": ChoiceType(options=["x", "y"]),
        "g": ListType(item=PERSON),
        "h": PERSON,
    }
    assert parsed.function == "f"
    assert parsed.object_result is True
    assert [(o.name, o.type) for o in parsed.outputs] == [(f.name, f.type) for f in PERSON.fields]


def test_parser_other_return_is_one_result_output() -> None:
    parsed = parse("def f(a: int) -> list[str]:" + ONE)
    assert [(o.name, o.type) for o in parsed.outputs] == [("result", ListType(item=TEXT))]
    assert parsed.object_result is False
    assert [p.required for p in parsed.inputs] == [True]


def test_parser_default_makes_an_input_optional_with_that_default() -> None:
    parsed = parse(
        "def f(a: int = 3, *, b: str = 'x', c: list[int] = [1], d: bool = False, e: float = -1.5)"
        " -> int:" + ONE
    )
    assert parsed.problems == []
    assert [(p.name, p.required, p.default) for p in parsed.inputs] == [
        ("a", False, 3),
        ("b", False, "x"),
        ("c", False, [1]),
        ("d", False, False),
        ("e", False, -1.5),
    ]


def test_parser_allows_private_helpers_and_typed_dict_classes() -> None:
    parsed = parse(HELPERS)
    assert parsed.problems == []
    assert parsed.function == "go"
    assert [o.name for o in parsed.outputs] == ["total", "who"]
    assert [(p.name, p.required) for p in parsed.inputs] == [
        ("a", True),
        ("who", True),
        ("tag", False),
    ]


@pytest.mark.parametrize(
    ("code", "message"),
    [
        ("def f(a) -> int:" + ONE, "Parameter a: the type hint is missing."),
        ("def f(*a: int) -> int:" + ONE, "Parameter *a: *args is not supported."),
        ("def f(**a: int) -> int:" + ONE, "Parameter **a: **kwargs is not supported."),
        ("def f(a: set) -> int:" + ONE, "Parameter a: the type set is not supported."),
        ("def f(a: int | None) -> int:" + ONE, "Parameter a: this type hint is not supported."),
        ("def f(a: dict[str, int]) -> int:" + ONE, "Parameter a: this type hint is not supported."),
        ("def f(a: 'int') -> int:" + ONE, "Parameter a: this type hint is not supported."),
        ("def f(a: int) -> None:" + ONE, "Return type: this type hint is not supported."),
        ("def f(a: int):" + ONE, "The return type hint is missing."),
        ("def f(a: int = None) -> int:" + ONE, "Parameter a: None is not a supported default."),
        ("def f(a: int = 'x') -> int:" + ONE, EXPECTED_NUMBER),
        (
            "def f(a: int = len('x')) -> int:" + ONE,
            "Parameter a: the default must be a text, number, yes/no, list, or dict literal.",
        ),
        ("def f(a, /) -> int:" + ONE, "Parameter a: a positional-only parameter is not supported."),
        (
            "def f(_a: int) -> int:" + ONE,
            "Parameter _a: this name is not allowed. Use letters, digits, and underscore.",
        ),
        ("async def f(a: int) -> int:" + ONE, "An async function is not supported."),
        ("def _f(a: int) -> int:" + ONE, "The code needs exactly one public function. It has 0."),
        (
            "def f(a: int) -> int:" + ONE + "\ndef g() -> int:" + ONE,
            "The code needs exactly one public function. It has 2.",
        ),
        (
            "def f(a: int) -> int:" + ONE + "\nclass K:\n    pass\n",
            "The class K must be a TypedDict or have a private name.",
        ),
        (
            "def f(a: int) -> int\n    return 1\n",
            "The code has a syntax error. line 1: expected ':'",
        ),
        (LITERAL.format("1, 2"), "Parameter a: Literal options must be text."),
        (LITERAL.format("'x', 'x'"), "Parameter a: Literal options must be different."),
        (TYPED.format("pass"), "The TypedDict T has no fields."),
        (TYPED.format("a: list[T]"), "The TypedDict T contains itself."),
        (TYPED.format("1 + 1"), "The TypedDict T may contain only typed fields."),
    ],
)
def test_parser_refuses_with_a_clear_problem(code: str, message: str) -> None:
    assert message in parse(code).problems


def test_parser_reports_every_problem_of_several_parameters() -> None:
    assert len(parse("def f(a, *b, **c) -> int:" + ONE).problems) == 3
