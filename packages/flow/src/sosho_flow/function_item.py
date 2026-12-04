from abc import ABC, abstractmethod
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

from pydantic import BaseModel, JsonValue, ValidationError

from sosho_flow import host_runtime, node_context
from sosho_flow.errors import NodeError
from sosho_flow.resolver import FunctionSignature
from sosho_flow.run_folder import run_folder
from sosho_flow.settings import Port
from sosho_flow.value_types import ValueType

if TYPE_CHECKING:
    from sosho_flow.host_runtime import HostRuntime


class FunctionItem(Protocol):
    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature: ...

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]: ...


def problems_of(error: ValidationError) -> list[str]:
    return [f"{'.'.join(map(str, e['loc']))}: {e['msg']}".lstrip(": ") for e in error.errors()]


def port(name: str, kind: ValueType) -> Port:
    return Port(name=name, type=kind)


def host_for(item: str) -> "HostRuntime":
    try:
        return host_runtime.current()
    except NodeError as error:
        raise NodeError(f"The item {item} runs only in the flow host worker.") from error


def folder_for(item: str) -> Path:
    host = host_for(item)
    context = node_context.current()
    if context is None:
        raise NodeError(f"The item {item} needs a run.")
    return run_folder(host.settings.runs_dir, context.run_id)


class HostItem[S: BaseModel](ABC):
    settings_model: type[S]

    @abstractmethod
    def ports(self, settings: S) -> tuple[list[Port], list[Port]]: ...

    @abstractmethod
    async def call(self, settings: S, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]: ...

    def signature(self, settings: dict[str, JsonValue]) -> FunctionSignature:
        try:
            parsed = self.settings_model.model_validate(settings)
        except ValidationError as error:
            return FunctionSignature([], [], problems=problems_of(error))
        inputs, outputs = self.ports(parsed)
        return FunctionSignature(inputs, outputs)

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        return await self.call(self.settings_model.model_validate(settings), inputs)
