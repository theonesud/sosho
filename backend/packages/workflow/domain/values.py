import math

from pydantic import JsonValue

from backend.packages.workflow.domain.types import (
    ChoiceType,
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
    ValueType,
    YesNoType,
)


def check_value(value_type: ValueType, value: JsonValue, path: str = "value") -> list[str]:
    match value_type:
        case ListType(item=item):
            if not isinstance(value, list):
                return [f"{path}: expected a list"]
            return [p for i, v in enumerate(value) for p in check_value(item, v, f"{path}[{i}]")]
        case ObjectType(fields=fields):
            return _check_object(fields, value, path)
        case _:
            return _check_simple(value_type, value, path)


def _check_simple(value_type: ValueType, value: JsonValue, path: str) -> list[str]:
    match value_type:
        case TextType():
            ok, expected = isinstance(value, str), "text"
        case NumberType():
            ok, expected = _is_number(value), "a finite number"
        case YesNoType():
            ok, expected = isinstance(value, bool), "yes or no"
        case ChoiceType(options=options):
            ok, expected = isinstance(value, str) and value in options, f"one of {options}"
        case _:
            ok, expected = False, "a supported type"
    return [] if ok else [f"{path}: expected {expected}"]


def _is_number(value: JsonValue) -> bool:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return False
    return math.isfinite(value)


def _check_object(fields: list[NamedType], value: JsonValue, path: str) -> list[str]:
    if not isinstance(value, dict):
        return [f"{path}: expected an object"]
    names = {field.name for field in fields}
    problems = [f"{path}.{key}: unknown field" for key in value if key not in names]
    for field in fields:
        if field.name not in value:
            problems.append(f"{path}.{field.name}: missing field")
        else:
            problems += check_value(field.type, value[field.name], f"{path}.{field.name}")
    return problems


def to_json_schema(value_type: ValueType) -> dict[str, JsonValue]:
    match value_type:
        case TextType():
            return {"type": "string"}
        case NumberType():
            return {"type": "number"}
        case YesNoType():
            return {"type": "boolean"}
        case ChoiceType(options=options):
            return {"type": "string", "enum": list(options)}
        case ListType(item=item):
            return {"type": "array", "items": to_json_schema(item)}
        case ObjectType(fields=fields):
            return {
                "type": "object",
                "properties": {f.name: to_json_schema(f.type) for f in fields},
                "required": [f.name for f in fields],
                "additionalProperties": False,
            }
