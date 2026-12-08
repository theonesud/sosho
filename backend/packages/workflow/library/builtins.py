import math
import re
from collections.abc import Collection, Mapping
from typing import ClassVar, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.signatures import FunctionSignature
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
TARGETS: dict[str, ConvertKind] = {"text": "number", "number": "text", "yes_no": "text"}
ITEM_SLOT = re.compile(r"^item([1-9][0-9]*)$")


class MakeListSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_type: ValueType = Field(default_factory=TextType)
    count: int = Field(default=2, ge=1, le=MAX_LIST_ITEMS)


class JoinListSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    separator: str = "\n"


class ConvertSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: ConvertKind = "number"
    target: ConvertKind = "text"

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


def _highest_filled(wired: Mapping[str, ValueType], typed: Collection[str]) -> int:
    found = (ITEM_SLOT.match(name) for name in (*wired, *typed))
    return max((int(m.group(1)) for m in found if m), default=0)


class MakeList(SpecBase[MakeListSettings]):
    id = "make_list"
    description = "Make one list from the filled item slots, which hold one type."
    settings_model = MakeListSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"item_type": {"kind": "text"}, "count": 2}
    placement: Placement = "engine"

    def wired_settings(
        self,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType],
        typed: Collection[str] = (),
    ) -> dict[str, JsonValue]:
        count = min(max(2, _highest_filled(wired, typed) + 1), MAX_LIST_ITEMS)
        slots = {int(m.group(1)): name for name in wired if (m := ITEM_SLOT.match(name))}
        found = {**settings, "count": count}
        if slots:
            found["item_type"] = wired[slots[min(slots)]].model_dump(mode="json")
        return found

    def signature(
        self,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType] | None = None,
        typed: Collection[str] = (),
    ) -> FunctionSignature:
        found = super().signature(settings, wired, typed)
        top = _highest_filled(wired or {}, typed)
        inputs = [
            port.model_copy(update={"optional": int(port.name[4:]) > top}) for port in found.inputs
        ]
        return FunctionSignature(inputs, found.outputs, found.problems)

    def ports(self, settings: MakeListSettings) -> tuple[list[Port], list[Port]]:
        inputs = [
            Port(name=f"item{i}", type=settings.item_type) for i in range(1, settings.count + 1)
        ]
        return inputs, [Port(name="list", type=ListType(item=settings.item_type))]

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        del settings
        filled = sorted(
            (int(m.group(1)), value)
            for name, value in inputs.items()
            if (m := ITEM_SLOT.match(name))
        )
        return {"list": [value for _, value in filled]}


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

    def wired_settings(
        self,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType],
        typed: Collection[str] = (),
    ) -> dict[str, JsonValue]:
        del typed
        source = wired.get("value")
        kind = next((k for k, t in KIND_TYPES.items() if source == t), None)
        if kind is None:
            return settings
        return {**settings, "source": kind, "target": TARGETS[kind]}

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
