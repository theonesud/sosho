from dataclasses import dataclass

from sosho_flow.agent_gate import RoleGate
from sosho_flow.errors import NodeError
from sosho_flow.host_settings import HostSettings


@dataclass(frozen=True)
class HostRuntime:
    settings: HostSettings
    gate: RoleGate


_installed: list[HostRuntime] = []


def install(runtime: HostRuntime) -> None:
    _installed.clear()
    _installed.append(runtime)


def clear() -> None:
    _installed.clear()


def current() -> HostRuntime:
    if not _installed:
        raise NodeError("Agent nodes run only in the flow host worker.")
    return _installed[0]
