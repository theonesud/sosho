import time
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass

from pydantic_ai.models import Model

from sosho_engine.settings import Settings
from sosho_engine.spec.catalog import ToolRegistry
from sosho_engine.spec.kinds import QueueLimits, QueueName
from sosho_engine.store.repository import Store

ModelFactory = Callable[[str], Model]


class RateLimiter:
    def __init__(
        self, limit: int, window_seconds: float = 60.0, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}

    def __len__(self) -> int:
        return len(self._hits)

    def _sweep(self, now: float) -> None:
        stale = [
            key for key, hits in self._hits.items() if not hits or now - hits[-1] >= self._window
        ]
        for key in stale:
            del self._hits[key]

    def allow(self, key: str) -> bool:
        now = self._clock()
        self._sweep(now)
        hits = self._hits.setdefault(key, deque())
        while hits and now - hits[0] >= self._window:
            hits.popleft()
        if len(hits) >= self._limit:
            return False
        hits.append(now)
        return True


@dataclass(frozen=True)
class Runtime:
    settings: Settings
    store: Store
    tools: ToolRegistry
    models: ModelFactory
    webhook_limiter: RateLimiter
    queues: Mapping[QueueName, QueueLimits]


class RuntimeNotInstalledError(RuntimeError):
    pass


_installed: list[Runtime] = []


def install(runtime: Runtime) -> None:
    _installed.clear()
    _installed.append(runtime)


def current() -> Runtime:
    if not _installed:
        raise RuntimeNotInstalledError("the engine runtime is not installed")
    return _installed[0]
