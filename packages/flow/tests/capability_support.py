import asyncio
from collections.abc import Iterator
from pathlib import Path

import pytest
from pydantic import JsonValue
from runner_support import RESOLVER, function
from sosho_flow import Derived, NodeRunRecord, derive_ports
from sosho_flow.agent_gate import RoleGate
from sosho_flow.config import REPO_ROOT
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.host_runtime import clear as clear_host
from sosho_flow.host_runtime import install as install_host
from sosho_flow.host_settings import HostSettings
from sosho_flow.node_run import execute_node

SKILLS = REPO_ROOT / ".agents" / "skills"


@pytest.fixture
def host(tmp_path: Path) -> Iterator[HostSettings]:
    settings = HostSettings(runs_dir=tmp_path / "runs", skills_dir=SKILLS)
    install_host(HostRuntime(settings, RoleGate({})))
    yield settings
    clear_host()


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
