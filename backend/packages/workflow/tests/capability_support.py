import asyncio
from collections.abc import Iterator
from pathlib import Path

import pytest
from pydantic import JsonValue
from runner_support import RESOLVER, function, install_store

from backend.common.paths import REPO_ROOT
from backend.database.workflow.records import NodeRunRecord
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.derive import Derived, derive_ports
from backend.packages.workflow.engine.step import execute_node
from backend.packages.workflow.host.context import HostContext
from backend.packages.workflow.host.context import clear as clear_host
from backend.packages.workflow.host.context import install as install_host
from backend.packages.workflow.host.gate import RoleGate
from backend.packages.workflow.host.settings import HostSettings

SKILLS = REPO_ROOT / ".agents" / "skills"


@pytest.fixture
def host(tmp_path: Path) -> Iterator[HostSettings]:
    settings = HostSettings(runs_dir=tmp_path / "runs", skills_dir=SKILLS)
    store = WorkflowStore(f"sqlite:///{tmp_path}/capabilities.sqlite")
    store.create_tables()
    install_store(store)
    install_host(HostContext(settings, RoleGate({})))
    yield settings
    clear_host()
    store.close()


def run_item(
    item: str,
    settings: dict[str, JsonValue],
    values: dict[str, JsonValue],
    run_id: str = "run-1",
) -> NodeRunRecord:
    node = function("n1", item, settings)
    derived = derive_ports(node, RESOLVER)
    assert isinstance(derived, Derived)
    node.inputs, node.outputs = derived.inputs, derived.outputs
    return asyncio.run(execute_node(run_id, node, values, 1))
