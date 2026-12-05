from abc import ABC, abstractmethod
from typing import ClassVar, Literal, Protocol

from pydantic import BaseModel, JsonValue, ValidationError

from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.signatures import FunctionSignature
from backend.packages.workflow.domain.types import ValueType

Placement = Literal["engine", "host"]


class ItemSpec(Protocol):
    @property
    def id(self) -> str: ...

    @property
    def description(self) -> str: ...

    @property
    def settings_model(self) -> type[BaseModel]: ...

    example_settings: ClassVar[dict[str, JsonValue]]

    @property
    def placement(self) -> Placement: ...

    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature: ...


def problems_of(error: ValidationError) -> list[str]:
    return [f"{'.'.join(map(str, e['loc']))}: {e['msg']}".lstrip(": ") for e in error.errors()]


def port(name: str, kind: ValueType) -> Port:
    return Port(name=name, type=kind)


class SpecBase[S: BaseModel](ABC):
    id: str
    description: str
    settings_model: type[S]
    example_settings: ClassVar[dict[str, JsonValue]]
    placement: Placement

    @abstractmethod
    def ports(self, settings: S) -> tuple[list[Port], list[Port]]: ...

    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        try:
            parsed = self.settings_model.model_validate(settings)
        except ValidationError as error:
            return FunctionSignature([], [], problems=problems_of(error))
        inputs, outputs = self.ports(parsed)
        return FunctionSignature(inputs, outputs)


class EngineItem(ItemSpec, Protocol):
    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]: ...
