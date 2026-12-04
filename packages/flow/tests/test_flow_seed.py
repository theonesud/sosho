import json
from pathlib import Path

import httpx
import pytest
from pydantic import JsonValue
from sosho_flow import (
    AgentNode,
    HumanNode,
    LibraryResolver,
    Workflow,
    check_workflow,
    parse_workflow,
)
from sosho_flow.seed import SEED_DIR, SeedError, SeedFile, load_seed_files, seed_workflows

SEEDS = load_seed_files()
EXPECTED = 22


def test_every_old_workflow_has_a_seed_file() -> None:
    assert len(SEEDS) == EXPECTED
    assert len({seed.name for seed in SEEDS}) == EXPECTED


@pytest.mark.parametrize("seed", SEEDS, ids=lambda seed: seed.id)
def test_seed_file_passes_the_check(seed: SeedFile) -> None:
    workflow = parse_workflow(seed.draft())
    assert isinstance(workflow, Workflow), workflow
    assert check_workflow(workflow, LibraryResolver()) == []
    assert any(isinstance(n, AgentNode) for n in workflow.nodes)
    for node in workflow.nodes:
        if isinstance(node, AgentNode):
            assert node.settings.role in {"main", "subagent", "subagent-code", "local-uncensored"}
            assert node.settings.user_prompt
        if isinstance(node, HumanNode):
            assert node.settings.allow_reject


class FakeApi:
    def __init__(self) -> None:
        self.workflows: dict[str, list[JsonValue]] = {}
        self.posts: list[str] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "GET":
            wid = path.rsplit("/", 1)[1]
            if wid not in self.workflows:
                return httpx.Response(404, json={"error": {"code": "not_found"}})
            versions = self.workflows[wid]
            return httpx.Response(200, json={"id": wid, "latest_version": len(versions) or None})
        self.posts.append(path)
        body = json.loads(request.content)
        if path == "/workflows":
            self.workflows[body["id"]] = []
            return httpx.Response(201, json={})
        wid = path.split("/")[2]
        self.workflows[wid].append(body["workflow"])
        return httpx.Response(201, json={"version": len(self.workflows[wid]), "problems": []})


def test_seed_creates_missing_workflows_once_and_keeps_existing_ones() -> None:
    api = FakeApi()
    with httpx.Client(base_url="http://flow", transport=httpx.MockTransport(api.handle)) as client:
        first = seed_workflows(client)
        assert len(first.created) == EXPECTED
        assert first.kept == []
        posts = len(api.posts)
        second = seed_workflows(client)
        assert second.created == []
        assert len(second.kept) == EXPECTED
        assert len(api.posts) == posts


def test_seed_refuses_a_file_whose_id_differs_from_its_name(tmp_path: Path) -> None:
    source = next(SEED_DIR.glob("*.json"))
    (tmp_path / "other.json").write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    with pytest.raises(SeedError, match="differs from the file name"):
        load_seed_files(tmp_path)
