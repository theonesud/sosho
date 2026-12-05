from collections.abc import Callable

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from sosho_flow.code_parse import MAX_CODE_CHARS, CodeParse, parse_code
from sosho_flow.resolver import FunctionSignature

INLINE_ITEM = "code:inline"
ITEM_PREFIX = "code:"
CodeLookup = Callable[[str, int], str | None]


class InlineSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=MAX_CODE_CHARS)


class VersionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)


def is_code_item(item: str) -> bool:
    return item.startswith(ITEM_PREFIX)


def library_item(item_id: str) -> str:
    return f"{ITEM_PREFIX}{item_id}"


def _problems(error: ValidationError) -> list[str]:
    return [f"{'.'.join(map(str, e['loc']))}: {e['msg']}".lstrip(": ") for e in error.errors()]


def source_for(item: str, settings: dict[str, JsonValue], lookup: CodeLookup) -> str | list[str]:
    try:
        if item == INLINE_ITEM:
            return InlineSettings.model_validate(settings).code
        version = VersionSettings.model_validate(settings).version
    except ValidationError as error:
        return _problems(error)
    found = lookup(item.removeprefix(ITEM_PREFIX), version)
    return found if found is not None else [f"Library item {item} version {version} was not found."]


def parsed_source(item: str, settings: dict[str, JsonValue], lookup: CodeLookup) -> CodeParse:
    source = source_for(item, settings, lookup)
    return CodeParse(problems=source) if isinstance(source, list) else parse_code(source)


def code_signature(
    item: str, settings: dict[str, JsonValue], lookup: CodeLookup
) -> FunctionSignature:
    parsed = parsed_source(item, settings, lookup)
    return FunctionSignature(parsed.inputs, parsed.outputs, problems=parsed.problems)
