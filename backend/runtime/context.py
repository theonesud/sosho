from dataclasses import dataclass

from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.context import EngineContext
from backend.runtime.settings import Settings


@dataclass(frozen=True)
class AppContext:
    settings: Settings
    workflow: EngineContext


def build(settings: Settings) -> AppContext:
    return AppContext(settings, engine_context.build(settings))
