from dataclasses import dataclass

from sosho_flow.config import Settings
from sosho_flow.store import FlowStore
from sosho_flow.workflow_store import WorkflowStore


@dataclass(frozen=True)
class Service:
    settings: Settings
    store: FlowStore
    workflows: WorkflowStore


class ServiceNotInstalledError(RuntimeError):
    pass


_installed: list[Service] = []


def build(settings: Settings) -> Service:
    store = FlowStore(settings.db_url)
    return Service(settings, store, WorkflowStore(store.engine))


def install(service: Service) -> None:
    _installed.clear()
    _installed.append(service)


def current() -> Service:
    if not _installed:
        raise ServiceNotInstalledError("the flow service is not installed")
    return _installed[0]
