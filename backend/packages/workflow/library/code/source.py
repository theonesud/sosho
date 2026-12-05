from collections.abc import Callable

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from backend.packages.workflow.domain.signatures import FunctionSignature
from backend.packages.workflow.library.code.ids import INLINE_ITEM, ITEM_PREFIX
from backend.packages.workflow.library.code.parse import MAX_CODE_CHARS, CodeParse, parse_code
from backend.packages.workflow.library.spec import problems_of

CodeLookup = Callable[[str, int], str | None]


class InlineSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=MAX_CODE_CHARS)


class VersionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)


def source_for(item: str, settings: dict[str, JsonValue], lookup: CodeLookup) -> str | list[str]:
    try:
        if item == INLINE_ITEM:
            return InlineSettings.model_validate(settings).code
        version = VersionSettings.model_validate(settings).version
    except ValidationError as error:
        return problems_of(error)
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
