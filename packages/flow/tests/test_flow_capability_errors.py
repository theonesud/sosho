import asyncio
import json
import shutil
import stat
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest
from capability_support import host, run_item
from pydantic import SecretStr
from sosho_flow import cap_github, cap_youtube
from sosho_flow.cap_embed import call_embed, read_embedding
from sosho_flow.cap_github import Reply
from sosho_flow.cap_youtube import Segment
from sosho_flow.errors import NodeError
from sosho_flow.host_settings import HostSettings

__all__ = ["host"]
URL = "https://youtu.be/dQw4w9WgXcQ"
LOGIN = "X needs your logged-in Chrome session"
REAL_CLIENT = httpx.AsyncClient
Handler = Callable[[httpx.Request], httpx.Response]


def which_as(found: str | None) -> Callable[[str], str | None]:
    def which(name: str) -> str | None:
        del name
        return found

    return which


def mock_client(monkeypatch: pytest.MonkeyPatch, handler: Handler) -> None:
    def factory(*, timeout: float) -> httpx.AsyncClient:
        return REAL_CLIENT(transport=httpx.MockTransport(handler), timeout=timeout)

    monkeypatch.setattr(httpx, "AsyncClient", factory)


def test_youtube_maps_the_script_and_api_results(
    host: HostSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def segments(vid: str, language: str) -> list[Segment]:
        assert (vid, language) == ("dQw4w9WgXcQ", "de")
        return [Segment(start=0.0, text="Hello"), Segment(start=2.5, text="world")]

    async def title(vid: str) -> str:
        return f"Title of {vid}"

    monkeypatch.setattr(cap_youtube, "fetch_segments", segments)
    monkeypatch.setattr(cap_youtube, "fetch_title", title)
    done = run_item("youtube_transcript", {"language": "de"}, {"url": URL})
    assert done.error is None
    assert done.outputs == {
        "title": "Title of dQw4w9WgXcQ",
        "transcript": "Hello world",
        "segments": [{"start": 0.0, "text": "Hello"}, {"start": 2.5, "text": "world"}],
    }
    bad = run_item("youtube_transcript", {}, {"url": "https://example.com/x"})
    assert bad.error is not None
    assert "cannot read a YouTube video ID" in bad.error


def test_youtube_api_errors_get_a_clear_reason(
    host: HostSettings, monkeypatch: pytest.MonkeyPatch
) -> None:
    disabled = type("TranscriptsDisabled", (Exception,), {})
    odd = type("Odd", (Exception,), {})

    def make(error: Exception) -> type:
        class Api:
            def fetch(self, vid: str, languages: list[str]) -> list[object]:
                raise error

        return Api

    monkeypatch.setattr(cap_youtube, "YouTubeTranscriptApi", make(disabled("x")))
    with pytest.raises(NodeError) as first:
        asyncio.run(cap_youtube.fetch_segments("abcdefghijk", "en"))
    assert (
        str(first.value)
        == "YouTube gave no transcript for abcdefghijk: the video has no transcript."
    )
    monkeypatch.setattr(cap_youtube, "YouTubeTranscriptApi", make(odd("boom\nmore")))
    with pytest.raises(NodeError) as second:
        asyncio.run(cap_youtube.fetch_segments("abcdefghijk", "en"))
    assert str(second.value) == "YouTube gave no transcript for abcdefghijk: Odd: boom."


def test_youtube_title_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    mock_client(monkeypatch, lambda request: httpx.Response(200, json={"title": "T"}))
    assert asyncio.run(cap_youtube.fetch_title("abcdefghijk")) == "T"
    mock_client(monkeypatch, lambda request: httpx.Response(401))
    with pytest.raises(NodeError, match="YouTube answered 401 for the title"):
        asyncio.run(cap_youtube.fetch_title("abcdefghijk"))


def github_replies(
    monkeypatch: pytest.MonkeyPatch, info: Reply, readme: Reply, calls: list[str] | None = None
) -> None:
    async def reply(path: str, accept: str) -> Reply:
        if calls is not None:
            calls.append(path)
        return readme if path.endswith("/readme") else info

    monkeypatch.setattr(cap_github, "reply_for", reply)


REPO_JSON = (
    '{"description": null, "stargazers_count": 42, "language": "Rust",'
    ' "topics": ["a", "b"], "other": 1}'
)


def test_github_maps_the_reply(host: HostSettings, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []
    github_replies(monkeypatch, Reply(200, REPO_JSON), Reply(200, "R" * 300), calls)
    done = run_item(
        "github_repo_info", {"readme_max_chars": 100}, {"repo": "https://github.com/o/n"}
    )
    assert done.error is None
    assert done.outputs == {
        "description": "",
        "stars": 42,
        "language": "Rust",
        "topics": ["a", "b"],
        "readme": "R" * 100,
    }
    assert calls == ["repos/o/n", "repos/o/n/readme"]
    github_replies(monkeypatch, Reply(200, REPO_JSON), Reply(404, ""))
    assert run_item("github_repo_info", {}, {"repo": "o/n"}).outputs["readme"] == ""


def test_github_errors(host: HostSettings, monkeypatch: pytest.MonkeyPatch) -> None:
    github_replies(monkeypatch, Reply(404, ""), Reply(404, ""))
    missing = run_item("github_repo_info", {}, {"repo": "o/n"})
    assert missing.error == "Node n1: GitHub has no repo o/n, or it is private."
    github_replies(monkeypatch, Reply(403, ""), Reply(403, ""))
    limited = run_item("github_repo_info", {}, {"repo": "o/n"})
    assert limited.error is not None
    assert "The rate limit may be used up." in limited.error
    github_replies(monkeypatch, Reply(200, "[]"), Reply(200, ""))
    odd = run_item("github_repo_info", {}, {"repo": "o/n"})
    assert odd.error is not None
    assert "unknown shape" in odd.error
    github_replies(monkeypatch, Reply(200, REPO_JSON), Reply(500, ""))
    broken = run_item("github_repo_info", {}, {"repo": "o/n"})
    assert broken.error is not None
    assert "GitHub answered 500 for the README of o/n" in broken.error


def test_github_prefers_the_gh_cli_and_falls_back(monkeypatch: pytest.MonkeyPatch) -> None:
    used: list[str] = []

    async def gh(path: str, accept: str) -> Reply:
        used.append("gh")
        return gh_reply

    async def web(path: str, accept: str) -> Reply:
        used.append("http")
        return Reply(200, "web")

    gh_reply = Reply(200, "gh")
    monkeypatch.setattr(cap_github, "gh_reply", gh)
    monkeypatch.setattr(cap_github, "http_reply", web)
    monkeypatch.setattr(shutil, "which", which_as("/usr/bin/gh"))
    assert asyncio.run(cap_github.reply_for("p", "a")).body == "gh"
    gh_reply = Reply(401, "")
    assert asyncio.run(cap_github.reply_for("p", "a")).body == "web"
    gh_reply = Reply(404, "")
    assert asyncio.run(cap_github.reply_for("p", "a")).status == 404
    monkeypatch.setattr(shutil, "which", which_as(None))
    assert asyncio.run(cap_github.reply_for("p", "a")).body == "web"
    assert used == ["gh", "gh", "http", "gh", "http"]


def test_x_fails_clearly_without_the_chrome_session(
    host: HostSettings, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(shutil, "which", which_as(None))
    none = run_item("x_posts_fetch", {"source": "bookmarks"}, {})
    assert none.error is not None
    assert none.error.startswith(f"Node n1: {LOGIN}.")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "dokobot"
    fake.write_text("#!/bin/sh\necho 'not logged in' >&2\nexit 1\n")
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    monkeypatch.setenv("PATH", f"{bin_dir}:/usr/bin:/bin")
    monkeypatch.setattr(shutil, "which", which_as(str(fake)))
    failed = run_item("x_posts_fetch", {"source": "search"}, {"query": "tea"})
    assert failed.error is not None
    assert failed.error.startswith(f"Node n1: {LOGIN}.")
    fake.write_text("#!/bin/sh\necho 'Sign in to X'\n")
    wall = run_item("x_posts_fetch", {"source": "search"}, {"query": "tea"})
    assert wall.error == f"Node n1: {LOGIN}. X showed no posts."
    fake.write_text("#!/bin/sh\necho '@alice: first post'\n")
    seen = run_item("x_posts_fetch", {"source": "user", "screens": 2}, {"query": "@alice"})
    assert seen.error is None
    assert seen.outputs == {"posts": "@alice: first post"}


def embed_reply(request: httpx.Request) -> httpx.Response:
    assert request.url.path.endswith("/embeddings")
    assert request.headers["authorization"] == "Bearer k"
    assert json.loads(request.content)["model"] == "embed"
    return httpx.Response(
        200, json={"data": [{"embedding": [0.5, -1]}], "usage": {"prompt_tokens": 3}}
    )


def test_embed_call_and_errors(host: HostSettings) -> None:
    keyed = host.model_copy(update={"litellm_api_key": SecretStr("k")})
    transport = httpx.MockTransport(embed_reply)

    async def good() -> None:
        async with httpx.AsyncClient(transport=transport) as client:
            vector, usage = await call_embed(keyed, "hi", client)
        assert vector == [0.5, -1.0]
        assert usage is not None
        assert (usage.input_tokens, usage.total_tokens) == (3, 3)

    asyncio.run(good())

    async def refused() -> None:
        handler = httpx.MockTransport(lambda request: httpx.Response(500, text="down"))
        async with httpx.AsyncClient(transport=handler) as client:
            await call_embed(keyed, "hi", client)

    with pytest.raises(NodeError, match="LiteLLM answered 500: down"):
        asyncio.run(refused())
    with pytest.raises(NodeError, match="unknown shape"):
        read_embedding(b'{"data": 5}')
    with pytest.raises(NodeError, match="no embedding vector"):
        read_embedding(b'{"data": []}')
    nokey = keyed.model_copy(update={"litellm_api_key": None})
    with pytest.raises(NodeError, match="LITELLM_MASTER_KEY is not set"):
        asyncio.run(call_embed(nokey, "hi"))
    empty = run_item("embed", {}, {"text": "  "})
    assert empty.error == "Node n1: Input text: the text is empty."
