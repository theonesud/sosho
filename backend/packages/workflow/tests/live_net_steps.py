import asyncio
import uuid

import pytest
from live_support import LITELLM_URL, require_tool
from live_workflow import Live
from pydantic import JsonValue, SecretStr
from runner_support import TEXT, build, end_node, function, start_node, wire

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import ListType, NamedType, NumberType, ObjectType
from backend.packages.workflow.host.capabilities.embed import call_embed
from backend.packages.workflow.host.capabilities.github import JSON_ACCEPT, fetch_repo, reply_for
from backend.packages.workflow.host.capabilities.youtube import fetch_segments, fetch_title
from backend.packages.workflow.host.settings import HostSettings

VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
REPO = "https://github.com/octocat/Hello-World"
MISSING_VIDEO = "aaaaaaaaaaa"
SENTENCE = "a short sentence to embed"
SEGMENTS = ListType(
    item=ObjectType(
        fields=[NamedType(name="start", type=NumberType()), NamedType(name="text", type=TEXT)]
    )
)


def step_web_and_files(live: Live) -> None:
    require_tool("gh")
    nodes = [
        start_node(*(Port(name=n, type=TEXT) for n in ("url", "repo", "text", "path"))),
        function("yt", "youtube_transcript", {"language": "en"}),
        function("gh", "github_repo_info", {"readme_max_chars": 500}),
        function("emb", "embed", {}),
        function("save", "write_file", {}),
        function("load", "read_file", {}),
        end_node(
            NamedType(name="title", type=TEXT),
            NamedType(name="segments", type=SEGMENTS),
            NamedType(name="stars", type=NumberType()),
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
        wire("yt", "segments", "end", "segments"),
        wire("gh", "stars", "end", "stars"),
        wire("gh", "readme", "end", "readme"),
        wire("emb", "vector", "end", "vector"),
        wire("load", "content", "end", "content"),
    ]
    inputs: dict[str, JsonValue] = {
        "url": VIDEO,
        "repo": REPO,
        "text": SENTENCE,
        "path": "notes/summary.md",
    }
    detail = live.run(build(live.name("web"), nodes, wires), inputs, 180)
    assert detail.run.status == "done", detail.run.error
    out = detail.run.outputs
    assert "Never Gonna Give You Up" in str(out["title"])
    assert isinstance(out["segments"], list)
    assert out["segments"]
    assert out["content"] == SENTENCE
    stars = out["stars"]
    assert isinstance(stars, int | float)
    assert stars > 0
    assert 0 < len(str(out["readme"])) <= 500
    vector = out["vector"]
    assert isinstance(vector, list)
    assert len(vector) > 100


def step_path_escape(live: Live) -> None:
    nodes = [
        start_node(Port(name="path", type=TEXT)),
        function("load", "read_file", {}),
        end_node(NamedType(name="content", type=TEXT)),
    ]
    wires = [wire("start", "path", "load", "path"), wire("load", "content", "end", "content")]
    detail = live.run(build(live.name("escape"), nodes, wires), {"path": "../secret"})
    assert detail.run.status == "failed"
    load = next(r for r in detail.node_runs if r.node_id == "load")
    assert load.error == "Node load: Input path: '../secret' leaves the run folder."


def step_x_posts(live: Live) -> None:
    require_tool("dokobot")
    nodes = [
        start_node(Port(name="query", type=TEXT)),
        function("x", "x_posts_fetch", {"source": "user", "screens": 1}),
        end_node(NamedType(name="posts", type=TEXT)),
    ]
    wires = [wire("start", "query", "x", "query"), wire("x", "posts", "end", "posts")]
    detail = live.run(build(live.name("x"), nodes, wires), {"query": "@x"}, 240)
    assert detail.run.status == "done", detail.run.error
    assert str(detail.run.outputs["posts"]).strip()


def step_youtube_errors() -> None:
    with pytest.raises(NodeError, match=rf"YouTube gave no transcript for {MISSING_VIDEO}: "):
        asyncio.run(fetch_segments(MISSING_VIDEO, "en"))
    with pytest.raises(NodeError, match=r"YouTube answered 40\d for the title of video"):
        asyncio.run(fetch_title(MISSING_VIDEO))


def step_github_errors() -> None:
    gh = require_tool("gh")
    reply = asyncio.run(reply_for("repos/octocat/Hello-World", JSON_ACCEPT, gh_path=gh))
    assert reply.status == 200
    missing = f"missing-{uuid.uuid4().hex[:10]}"
    with pytest.raises(NodeError, match=r"GitHub has no repo octocat/missing-"):
        asyncio.run(fetch_repo("octocat", missing, 100))


def step_embed_errors(live: Live) -> None:
    nodes = [
        start_node(Port(name="text", type=TEXT)),
        function("emb", "embed", {}),
        end_node(NamedType(name="vector", type=ListType(item=NumberType()))),
    ]
    wires = [wire("start", "text", "emb", "text"), wire("emb", "vector", "end", "vector")]
    detail = live.run(build(live.name("embed"), nodes, wires), {"text": "  "})
    assert detail.run.status == "failed"
    emb = next(r for r in detail.node_runs if r.node_id == "emb")
    assert emb.error == "Node emb: Input text: the text is empty."
    settings = HostSettings(litellm_base_url=f"{LITELLM_URL}/v1")
    wrong = settings.model_copy(update={"litellm_api_key": SecretStr("wrong-key")})
    with pytest.raises(NodeError, match=r"LiteLLM answered 400: .*No connected db"):
        asyncio.run(call_embed(wrong, SENTENCE))
