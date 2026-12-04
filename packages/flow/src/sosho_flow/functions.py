import math
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError, model_validator

from sosho_flow.capabilities import CAPABILITIES
from sosho_flow.code_items import CodeLookup, code_signature, is_code_item
from sosho_flow.errors import NodeError
from sosho_flow.function_item import FunctionItem, problems_of
from sosho_flow.render import value_text
from sosho_flow.resolver import FunctionSignature, Resolver, WorkflowSignature
from sosho_flow.settings import Port
from sosho_flow.value_types import ListType, NumberType, TextType, ValueType, YesNoType

MAX_LIST_ITEMS = 100
ConvertKind = Literal["text", "number", "yes_no"]
KIND_TYPES: dict[str, ValueType] = {
    "text": TextType(),
    "number": NumberType(),
    "yes_no": YesNoType(),
}
CONVERSIONS = {("text", "number"), ("number", "text"), ("yes_no", "text")}


class MakeListSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_type: ValueType
    count: int = Field(ge=1, le=MAX_LIST_ITEMS)


class JoinListSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    separator: str = "\n"


class ConvertSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: ConvertKind
    target: ConvertKind

    @model_validator(mode="after")
    def _supported(self) -> Self:
        if (self.source, self.target) not in CONVERSIONS:
            raise ValueError(f"cannot convert {self.source} to {self.target}")
        return self


class MakeList:
    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        try:
            parsed = MakeListSettings.model_validate(settings)
        except ValidationError as error:
            return FunctionSignature([], [], problems=problems_of(error))
        inputs = [Port(name=f"item{i}", type=parsed.item_type) for i in range(1, parsed.count + 1)]
        return FunctionSignature(inputs, [Port(name="list", type=ListType(item=parsed.item_type))])

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        count = MakeListSettings.model_validate(settings).count
        return {"list": [inputs[f"item{i}"] for i in range(1, count + 1)]}


class JoinList:
    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        try:
            JoinListSettings.model_validate(settings)
        except ValidationError as error:
            return FunctionSignature([], [], problems=problems_of(error))
        return FunctionSignature(
            [Port(name="items", type=ListType(item=TextType()))],
            [Port(name="text", type=TextType())],
        )

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        separator = JoinListSettings.model_validate(settings).separator
        items = inputs["items"]
        if not isinstance(items, list):
            raise NodeError("Input items: expected a list of text.")
        return {"text": separator.join(value_text(item) for item in items)}


class ConvertType:
    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        try:
            parsed = ConvertSettings.model_validate(settings)
        except ValidationError as error:
            return FunctionSignature([], [], problems=problems_of(error))
        return FunctionSignature(
            [Port(name="value", type=KIND_TYPES[parsed.source])],
            [Port(name="result", type=KIND_TYPES[parsed.target])],
        )

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        parsed = ConvertSettings.model_validate(settings)
        value = inputs["value"]
        if parsed.target == "text":
            return {"result": value_text(value)}
        return {"result": _to_number(value)}


def _to_number(value: JsonValue) -> float | int:
    text = str(value).strip()
    try:
        number = float(text)
    except ValueError as error:
        raise NodeError(f"Input value: cannot convert {text!r} to a number.") from error
    if not math.isfinite(number):
        raise NodeError(f"Input value: cannot convert {text!r} to a finite number.")
    return int(number) if text.lstrip("+-").isdigit() else number


LIBRARY: dict[str, FunctionItem] = {
    "make_list": MakeList(),
    "convert_type": ConvertType(),
    "join_list": JoinList(),
    **{item_id: found.item for item_id, found in CAPABILITIES.items()},
}


def _no_code(item_id: str, version: int) -> str | None:
    del item_id, version
    return None


class LibraryResolver:
    def __init__(self, fallback: Resolver | None = None, code: CodeLookup = _no_code) -> None:
        self._fallback = fallback
        self._code = code

    def function(self, item_id: str, settings: dict[str, JsonValue]) -> FunctionSignature | None:
        if is_code_item(item_id):
            return code_signature(item_id, settings, self._code)
        item = LIBRARY.get(item_id)
        if item is not None:
            return item.signature(settings)
        return self._fallback.function(item_id, settings) if self._fallback else None

    def workflow(self, workflow_id: str, version: int) -> WorkflowSignature | None:
        return self._fallback.workflow(workflow_id, version) if self._fallback else None
