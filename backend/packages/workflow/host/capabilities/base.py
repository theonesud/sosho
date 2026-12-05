from abc import ABC, abstractmethod
from pathlib import Path
from typing import Protocol

from pydantic import BaseModel, JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.engine import node_context
from backend.packages.workflow.engine.paths import run_folder
from backend.packages.workflow.host import context as host_context
from backend.packages.workflow.host.context import HostContext


def host_for(item: str) -> HostContext:
    try:
        return host_context.current()
    except NodeError as error:
        raise NodeError(f"The item {item} runs only in the workflow host worker.") from error


def folder_for(item: str) -> Path:
    host = host_for(item)
    context = node_context.current()
    if context is None:
        raise NodeError(f"The item {item} needs a run.")
    return run_folder(host.settings.runs_dir, context.run_id)


class Runner(Protocol):
    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]: ...


class HostRunner[S: BaseModel](ABC):
    settings_model: type[S]

    @abstractmethod
    async def call(self, settings: S, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]: ...

    async def run(
        self, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        return await self.call(self.settings_model.model_validate(settings), inputs)
