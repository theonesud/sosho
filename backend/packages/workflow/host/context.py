from dataclasses import dataclass

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.host.gate import RoleGate
from backend.packages.workflow.host.settings import HostSettings


@dataclass(frozen=True)
class HostContext:
    settings: HostSettings
    gate: RoleGate


_installed: list[HostContext] = []


def install(context: HostContext) -> None:
    _installed.clear()
    _installed.append(context)


def clear() -> None:
    _installed.clear()


def current() -> HostContext:
    if not _installed:
        raise NodeError("Agent nodes run only in the workflow host worker.")
    return _installed[0]
