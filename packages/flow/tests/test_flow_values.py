import json

import pytest
from pydantic import JsonValue, ValidationError
from sosho_flow import (
    ChoiceType,
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
    ValueType,
    YesNoType,
    check_value,
    same_type,
    to_json_schema,
)

PERSON = ObjectType(
    fields=[
        NamedType(name="name", type=TextType()),
        NamedType(name="tags", type=ListType(item=ChoiceType(options=["a", "b"]))),
    ]
)

CASES: list[tuple[ValueType, JsonValue, JsonValue, dict[str, JsonValue]]] = [
    (TextType(), "x", 1, {"type": "string"}),
    (NumberType(), 1.5, True, {"type": "number"}),
    (YesNoType(), False, 0, {"type": "boolean"}),
    (ChoiceType(options=["a", "b"]), "a", "c", {"type": "string", "enum": ["a", "b"]}),
    (ListType(item=NumberType()), [1, 2], [1, "x"], {"type": "array", "items": {"type": "number"}}),
    (
        PERSON,
        {"name": "n", "tags": ["a"]},
        {"name": 1, "tags": ["z"], "extra": 1},
        {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "tags": {"type": "array", "items": {"type": "string", "enum": ["a", "b"]}},
            },
            "required": ["name", "tags"],
            "additionalProperties": False,
        },
    ),
]


@pytest.mark.parametrize(("value_type", "good", "bad", "schema"), CASES)
def test_value_type_checks_values_and_builds_schema(
    value_type: ValueType, good: JsonValue, bad: JsonValue, schema: dict[str, JsonValue]
) -> None:
    assert check_value(value_type, good) == []
    assert check_value(value_type, bad) != []
    assert to_json_schema(value_type) == schema
    json.dumps(schema)


def test_value_problems_name_the_path_and_types_compare_exactly() -> None:
    problems = check_value(PERSON, {"name": 1, "tags": ["z"], "extra": 1})
    assert problems == [
        "value.extra: unknown field",
        "value.name: expected text",
        "value.tags[0]: expected one of ['a', 'b']",
    ]
    assert check_value(PERSON, {"name": "n"}) == ["value.tags: missing field"]
    assert check_value(NumberType(), float("nan")) != []
    assert same_type(ListType(item=TextType()), ListType(item=TextType()))
    assert not same_type(ListType(item=TextType()), ListType(item=NumberType()))
    assert not same_type(ChoiceType(options=["a"]), ChoiceType(options=["a", "b"]))
    assert not same_type(TextType(), NumberType())


def test_invalid_type_definitions_are_refused() -> None:
    with pytest.raises(ValidationError):
        ChoiceType(options=["a", "a"])
    with pytest.raises(ValidationError):
        ObjectType(fields=[NamedType(name="a", type=TextType())] * 2)
    with pytest.raises(ValidationError):
        NamedType(name="1bad", type=TextType())
