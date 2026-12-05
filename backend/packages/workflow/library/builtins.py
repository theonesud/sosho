import math
from typing import ClassVar, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.template import value_text
from backend.packages.workflow.domain.types import (
    ListType,
    NumberType,
    TextType,
    ValueType,
    YesNoType,
)
from backend.packages.workflow.library.spec import Placement, SpecBase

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


def to_number(value: JsonValue) -> float | int:
    text = str(value).strip()
    try:
        number = float(text)
    except ValueError as error:
        raise NodeError(f"Input value: cannot convert {text!r} to a number.") from error
    if not math.isfinite(number):
        raise NodeError(f"Input value: cannot convert {text!r} to a finite number.")
    return int(number) if text.lstrip("+-").isdigit() else number


class MakeList(SpecBase[MakeListSettings]):
    id = "make_list"
    description = "Make one list from a fixed number of input values of one type."
    settings_model = MakeListSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"item_type": {"kind": "text"}, "count": 2}
    placement: Placement = "engine"

    def ports(self, settings: MakeListSettings) -> tuple[list[Port], list[Port]]:
        inputs = [
            Port(name=f"item{i}", type=settings.item_type) for i in range(1, settings.count + 1)
        ]
        return inputs, [Port(name="list", type=ListType(item=settings.item_type))]

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        count = MakeListSettings.model_validate(settings).count
        return {"list": [inputs[f"item{i}"] for i in range(1, count + 1)]}


class JoinList(SpecBase[JoinListSettings]):
    id = "join_list"
    description = "Join a list of text into one text with a separator."
    settings_model = JoinListSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"separator": "\n"}
    placement: Placement = "engine"

    def ports(self, settings: JoinListSettings) -> tuple[list[Port], list[Port]]:
        del settings
        return (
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


class ConvertType(SpecBase[ConvertSettings]):
    id = "convert_type"
    description = "Convert one value to text or to a number."
    settings_model = ConvertSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"source": "number", "target": "text"}
    placement: Placement = "engine"

    def ports(self, settings: ConvertSettings) -> tuple[list[Port], list[Port]]:
        return (
            [Port(name="value", type=KIND_TYPES[settings.source])],
            [Port(name="result", type=KIND_TYPES[settings.target])],
        )

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        parsed = ConvertSettings.model_validate(settings)
        value = inputs["value"]
        if parsed.target == "text":
            return {"result": value_text(value)}
        return {"result": to_number(value)}
