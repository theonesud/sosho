from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from backend.database.workflow.library import LibraryStore
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.engine.executors import ExecutorTable, engine_executors
from backend.packages.workflow.engine.stores import VersionStore


class EngineSettings(Protocol):
    @property
    def db_url(self) -> str: ...

    @property
    def models_file(self) -> Path: ...

    @property
    def skills_dir(self) -> Path: ...

    @property
    def prompts_dir(self) -> Path: ...

    @property
    def runs_dir(self) -> Path: ...


@dataclass(frozen=True)
class EngineContext:
    settings: EngineSettings
    store: WorkflowStore
    workflows: VersionStore
    library: LibraryStore
    executors: ExecutorTable


class ContextNotInstalledError(RuntimeError):
    pass


_installed: list[EngineContext] = []


def build(settings: EngineSettings, executors: ExecutorTable | None = None) -> EngineContext:
    store = WorkflowStore(settings.db_url)
    return EngineContext(
        settings,
        store,
        VersionStore(store.engine),
        LibraryStore(store.engine),
        executors if executors is not None else engine_executors(),
    )


def install(context: EngineContext) -> None:
    _installed.clear()
    _installed.append(context)


def current() -> EngineContext:
    if not _installed:
        raise ContextNotInstalledError("the workflow engine context is not installed")
    return _installed[0]
