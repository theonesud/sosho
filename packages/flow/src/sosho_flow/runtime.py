from sosho_flow.store import FlowStore


class StoreNotInstalledError(RuntimeError):
    pass


_installed: list[FlowStore] = []


def install(store: FlowStore) -> None:
    _installed.clear()
    _installed.append(store)


def current() -> FlowStore:
    if not _installed:
        raise StoreNotInstalledError("the flow store is not installed")
    return _installed[0]
