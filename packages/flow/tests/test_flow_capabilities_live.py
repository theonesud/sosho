import os
import uuid
from collections.abc import Iterator

import httpx
import pytest
from api_support import dump
from pydantic import JsonValue
from runner_support import TEXT, build, end_node, function, start_node, wire
from sosho_flow import ListType, NamedType, Node, NumberType, ObjectType, Port, RunDetail, Wire

from tests.conftest import container_env, require_service

FLOW_URL = os.environ.get("SOSHO_ENGINE_URL", "http://127.0.0.1:3000")
VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
REPO = "https://github.com/octocat/Hello-World"
pytestmark = pytest.mark.integration
SEGMENTS = ListType(
    item=ObjectType(
        fields=[NamedType(name="start", type=NumberType()), NamedType(name="text", type=TEXT)]
    )
)


@pytest.fixture
def live() -> Iterator[httpx.Client]:
    require_service("flow-api", f"{FLOW_URL}/health")
    token = os.environ.get("SOSHO_ENGINE_API_TOKEN", "") or container_env(
        "flow-api", "SOSHO_ENGINE_API_TOKEN"
    )
    if not token:
        pytest.skip("The flow token is not set. Run make setup, then make up.")
    with httpx.Client(
        base_url=FLOW_URL, headers={"Authorization": f"Bearer {token}"}, timeout=60.0
    ) as client:
        yield client


def run_workflow(
    live: httpx.Client, nodes: list[Node], wires: list[Wire], inputs: dict[str, JsonValue]
) -> RunDetail:
    workflow = build(f"caps_{uuid.uuid4().hex[:10]}", nodes, wires)
    created = live.post("/workflows", json={"id": workflow.id, "name": workflow.id})
    assert created.status_code == 201, created.text
    saved = live.post(
        f"/workflows/{workflow.id}/versions", json={"workflow": dump(workflow), "base_version": 0}
    )
    assert saved.status_code == 201, saved.text
    assert saved.json()["problems"] == []
    started = live.post(f"/workflows/{workflow.id}/runs", json={"inputs": inputs})
    assert started.status_code == 202, started.text
    run_id = started.json()["run_id"]
    with live.stream("GET", f"/runs/{run_id}/events", timeout=120) as response:
        "".join(response.iter_text())
    return RunDetail.model_validate(live.get(f"/runs/{run_id}").json())


def test_youtube_github_embed_and_files_run_through_the_live_worker(live: httpx.Client) -> None:
    nodes = [
        start_node(
            Port(name="url", type=TEXT),
            Port(name="repo", type=TEXT),
            Port(name="text", type=TEXT),
            Port(name="path", type=TEXT),
        ),
        function("yt", "youtube_transcript", {"language": "en"}),
        function("gh", "github_repo_info", {"readme_max_chars": 500}),
        function("emb", "embed", {}),
        function("save", "write_file", {}),
        function("load", "read_file", {}),
        end_node(
            NamedType(name="title", type=TEXT),
            NamedType(name="transcript", type=TEXT),
            NamedType(name="segments", type=SEGMENTS),
            NamedType(name="stars", type=NumberType()),
            NamedType(name="topics", type=ListType(item=TEXT)),
            NamedType(name="readme", type=TEXT),
            NamedType(name="vector", type=ListType(item=NumberType())),
            NamedType(name="content", type=TEXT),
        ),
    ]
    wires = [
        wire("start", "url", "yt", "url"),
        wire("start", "repo", "gh", "repo"),
        wire("start", "text", "emb", "text"),
        wire("start", "path", "save", "path"),
        wire("start", "text", "save", "content"),
        wire("save", "path", "load", "path"),
        wire("yt", "title", "end", "title"),
        wire("yt", "transcript", "end", "transcript"),
        wire("yt", "segments", "end", "segments"),
        wire("gh", "stars", "end", "stars"),
        wire("gh", "topics", "end", "topics"),
        wire("gh", "readme", "end", "readme"),
        wire("emb", "vector", "end", "vector"),
        wire("load", "content", "end", "content"),
    ]
    inputs: dict[str, JsonValue] = {
        "url": VIDEO,
        "repo": REPO,
        "text": "a short sentence to embed",
        "path": "notes/summary.md",
    }
    detail = run_workflow(live, nodes, wires, inputs)
    assert detail.run.status == "done", detail.run.error
    out = detail.run.outputs
    title = out["title"]
    assert isinstance(title, str)
    assert "Never Gonna Give You Up" in title
    assert isinstance(out["transcript"], str)
    assert out["transcript"]
    segments = out["segments"]
    assert isinstance(segments, list)
    assert segments
    assert out["content"] == "a short sentence to embed"
    stars = out["stars"]
    assert isinstance(stars, int | float)
    assert stars > 0
    readme = out["readme"]
    assert isinstance(readme, str)
    assert 0 < len(readme) <= 500
    vector = out["vector"]
    assert isinstance(vector, list)
    assert len(vector) > 100


def test_a_path_that_leaves_the_run_folder_fails_the_node_with_a_clear_error(
    live: httpx.Client,
) -> None:
    nodes = [
        start_node(Port(name="path", type=TEXT)),
        function("load", "read_file", {}),
        end_node(NamedType(name="content", type=TEXT)),
    ]
    wires = [wire("start", "path", "load", "path"), wire("load", "content", "end", "content")]
    detail = run_workflow(live, nodes, wires, {"path": "../secret"})
    assert detail.run.status == "failed"
    load = next(r for r in detail.node_runs if r.node_id == "load")
    assert load.error == "Node load: Input path: '../secret' leaves the run folder."
