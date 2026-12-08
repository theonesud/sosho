import threading
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest
import uvicorn
from api_support import AUTH, leftover_rows, workflow_settings
from fastapi import FastAPI

from backend.common.paths import REPO_ROOT
from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.check import check_workflow, parse_workflow
from backend.packages.workflow.domain.nodes import AgentNode, HumanNode, Workflow
from backend.packages.workflow.library.resolver import LibraryResolver
from backend.packages.workflow.library.roles import read_roles
from backend.packages.workflow.services.catalog import read_skills
from backend.runtime.api import create_app
from backend.runtime.context import build as build_context
from backend.runtime.seed import SEED_DIR, SeedError, load_seed_files, seed_workflows

SEEDS = load_seed_files()
ROLES = {"main", "subagent", "subagent-code", "local-uncensored"}


def step_every_seed_file_is_loaded_and_passes_the_check() -> None:
    files = sorted(SEED_DIR.glob("*.json"))
    assert files
    assert len(SEEDS) == len(files)
    assert len({seed.name for seed in SEEDS}) == len(files)
    catalogs = Catalogs(
        roles=frozenset(r.name for r in read_roles(REPO_ROOT / "models.yaml")),
        skills=frozenset(k.name for k in read_skills(REPO_ROOT / ".agents" / "skills")),
    )
    for seed in SEEDS:
        workflow = parse_workflow(seed.draft())
        assert isinstance(workflow, Workflow), (seed.id, workflow)
        assert check_workflow(workflow, LibraryResolver(), None, catalogs).problems == [], seed.id
        assert any(isinstance(n, AgentNode) for n in workflow.nodes), seed.id
        for node in workflow.nodes:
            if isinstance(node, AgentNode):
                assert node.settings.role in ROLES, seed.id
                assert node.settings.user_prompt, seed.id
            if isinstance(node, HumanNode):
                assert node.settings.allow_reject, seed.id


@contextmanager
def served(app: FastAPI) -> Generator[str]:
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning"))
    thread = threading.Thread(target=server.run)
    thread.start()
    for _ in range(500):
        if server.started:
            break
        time.sleep(0.02)
    assert server.started, "The API server did not start."
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        thread.join(timeout=30)


def step_seed_creates_missing_workflows_once_keeps_existing_ones_and_deletes(
    tmp_path: Path,
) -> None:
    settings = workflow_settings(
        db_url=f"sqlite:///{tmp_path / 'workflow.sqlite'}", runs_dir=tmp_path / "runs"
    )
    active = build_context(settings)
    with served(create_app(active)) as url, httpx.Client(base_url=url, headers=AUTH) as client:
        first = seed_workflows(client)
        assert len(first.created) == len(SEEDS)
        assert first.kept == []
        second = seed_workflows(client)
        assert second.created == []
        assert len(second.kept) == len(SEEDS)
        listed = client.get("/api/workflow/workflows").json()
        assert len(listed) == len(SEEDS)
        assert {item["latest_version"] for item in listed} == {1}
        for item in listed:
            assert client.delete(f"/api/workflow/workflows/{item['id']}").status_code == 204
    assert leftover_rows(active.workflow.store.engine) == {}


def step_seed_refuses_a_file_whose_id_differs_from_its_name(tmp_path: Path) -> None:
    source = next(SEED_DIR.glob("*.json"))
    (tmp_path / "other.json").write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    with pytest.raises(SeedError, match="differs from the file name"):
        load_seed_files(tmp_path)
