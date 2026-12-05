from __future__ import annotations

from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Discriminator, Field, model_validator

IDENTIFIER = r"^[A-Za-z][A-Za-z0-9_]{0,63}$"


class Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class TextType(Frozen):
    kind: Literal["text"] = "text"


class NumberType(Frozen):
    kind: Literal["number"] = "number"


class YesNoType(Frozen):
    kind: Literal["yes_no"] = "yes_no"


class ChoiceType(Frozen):
    kind: Literal["choice"] = "choice"
    options: list[str] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique_options(self) -> Self:
        if len(set(self.options)) != len(self.options):
            raise ValueError("choice options must be unique")
        return self


class ListType(Frozen):
    kind: Literal["list"] = "list"
    item: ValueType


class NamedType(Frozen):
    name: str = Field(pattern=IDENTIFIER)
    type: ValueType


class ObjectType(Frozen):
    kind: Literal["object"] = "object"
    fields: list[NamedType] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique_fields(self) -> Self:
        ensure_unique_names([field.name for field in self.fields], "object field")
        return self


type ValueType = Annotated[
    TextType | NumberType | YesNoType | ChoiceType | ListType | ObjectType,
    Discriminator("kind"),
]


def ensure_unique_names(names: list[str], what: str) -> None:
    seen: set[str] = set()
    for name in names:
        if name in seen:
            raise ValueError(f"duplicate {what} name: {name}")
        seen.add(name)


def same_type(left: ValueType, right: ValueType) -> bool:
    return left == right
