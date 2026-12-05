import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from backend.packages.workflow.library.roles import read_roles


def role_limits(models_file: Path) -> dict[str, int]:
    return {role.name: role.concurrency for role in read_roles(models_file)}


class RoleGate:
    def __init__(self, limits: dict[str, int]) -> None:
        self._limits = limits
        self._gates: dict[str, asyncio.Semaphore] = {}

    def limit(self, role: str) -> int:
        return max(self._limits.get(role, 1), 1)

    @asynccontextmanager
    async def hold(self, role: str) -> AsyncGenerator[None]:
        gate = self._gates.setdefault(role, asyncio.Semaphore(self.limit(role)))
        async with gate:
            yield
