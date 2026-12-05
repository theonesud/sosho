import asyncio
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from live_support import LITELLM_URL, litellm_key
from pydantic import JsonValue, SecretStr
from runner_support import install_store

from backend.common.paths import REPO_ROOT
from backend.database.workflow.records import NodeRunRecord
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.nodes import AgentNode
from backend.packages.workflow.engine.step import execute_node
from backend.packages.workflow.host.context import HostContext
from backend.packages.workflow.host.context import clear as clear_host
from backend.packages.workflow.host.context import install as install_host
from backend.packages.workflow.host.gate import RoleGate, role_limits
from backend.packages.workflow.host.settings import HostSettings


@contextmanager
def live_host(
    folder: Path, repo_root: Path = REPO_ROOT
) -> Generator[tuple[WorkflowStore, HostSettings]]:
    folder.mkdir(parents=True, exist_ok=True)
    key = litellm_key()
    store = WorkflowStore(f"sqlite:///{folder / 'workflow.sqlite'}")
    store.create_tables()
    install_store(store)
    settings = HostSettings(
        runs_dir=folder / "runs",
        text_interval_seconds=0.0,
        repo_root=repo_root,
        litellm_base_url=f"{LITELLM_URL}/v1",
    ).model_copy(update={"litellm_api_key": SecretStr(key)})
    install_host(HostContext(settings, RoleGate(role_limits(REPO_ROOT / "models.yaml"))))
    try:
        yield store, settings
    finally:
        clear_host()
        store.close()


def run_node(run_id: str, node: AgentNode, values: dict[str, JsonValue]) -> NodeRunRecord:
    return asyncio.run(execute_node(run_id, node, values, 1))
