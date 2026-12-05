import asyncio
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from live_support import LITELLM_URL, litellm_key
from pydantic import JsonValue, SecretStr
from sosho_flow import AgentNode, FlowStore, NodeRunRecord, install_store
from sosho_flow.agent_gate import RoleGate, role_limits
from sosho_flow.config import REPO_ROOT
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.host_runtime import clear as clear_host
from sosho_flow.host_runtime import install as install_host
from sosho_flow.host_settings import HostSettings
from sosho_flow.node_run import execute_node


@contextmanager
def live_host(
    folder: Path, repo_root: Path = REPO_ROOT
) -> Generator[tuple[FlowStore, HostSettings]]:
    folder.mkdir(parents=True, exist_ok=True)
    key = litellm_key()
    store = FlowStore(f"sqlite:///{folder / 'flow.sqlite'}")
    store.create_tables()
    install_store(store)
    settings = HostSettings(
        runs_dir=folder / "runs",
        text_interval_seconds=0.0,
        repo_root=repo_root,
        litellm_base_url=f"{LITELLM_URL}/v1",
    ).model_copy(update={"litellm_api_key": SecretStr(key)})
    install_host(HostRuntime(settings, RoleGate(role_limits(REPO_ROOT / "models.yaml"))))
    try:
        yield store, settings
    finally:
        clear_host()
        store.close()


def run_node(run_id: str, node: AgentNode, values: dict[str, JsonValue]) -> NodeRunRecord:
    return asyncio.run(execute_node(run_id, node, values, 1))
