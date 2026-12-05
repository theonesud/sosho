import asyncio
from pathlib import Path

import httpx
import pytest
from capability_support import SKILLS, run_item
from pydantic import JsonValue
from runner_support import RESOLVER
from youtube_transcript_api import TranscriptsDisabled

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.types import (
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
)
from backend.packages.workflow.host.capabilities.embed import call_embed, read_embedding
from backend.packages.workflow.host.capabilities.files import safe_path
from backend.packages.workflow.host.capabilities.github import (
    Reply,
    Repo,
    check_reply,
    parse_repo,
    read_repo,
)
from backend.packages.workflow.host.capabilities.x_posts import read_harvest, x_target
from backend.packages.workflow.host.capabilities.youtube import (
    read_title,
    transcript_error,
    video_id,
)
from backend.packages.workflow.host.settings import HostSettings
from backend.packages.workflow.library.catalog import library_items
from backend.packages.workflow.library.registry import LIBRARY

TEXT = TextType()
SEGMENTS = ListType(
    item=ObjectType(
        fields=[NamedType(name="start", type=NumberType()), NamedType(name="text", type=TEXT)]
    )
)
SHAPES = {
    "youtube_transcript": (["url"], ["title", "transcript", "segments"]),
    "github_repo_info": (["repo"], ["description", "stars", "language", "topics", "readme"]),
    "x_posts_fetch": (["query"], ["posts"]),
    "embed": (["text"], ["vector"]),
    "write_file": (["path", "content"], ["path"]),
    "read_file": (["path"], ["content"]),
}


def step_each_item_has_the_typed_signature_and_a_settings_schema() -> None:
    items = {item.id: item for item in library_items()}
    for item_id, (inputs, outputs) in SHAPES.items():
        found = items[item_id]
        assert [p.name for p in found.example_inputs] == inputs
        assert [p.name for p in found.example_outputs] == outputs
        assert found.settings_schema["type"] == "object"
        assert found.description
        signature = RESOLVER.function(item_id, found.example_settings)
        assert signature is not None
        assert signature.problems == []
    types = {p.name: p.type for p in items["youtube_transcript"].example_outputs}
    assert types["segments"] == SEGMENTS
    assert types["title"] == TEXT
    stars = next(p for p in items["github_repo_info"].example_outputs if p.name == "stars")
    assert stars.type == NumberType()
    vector = items["embed"].example_outputs[0].type
    assert vector == ListType(item=NumberType())
    props = items["x_posts_fetch"].settings_schema["properties"]
    assert isinstance(props, dict)
    assert props["source"] == {
        "default": "search",
        "enum": ["user", "search", "bookmarks"],
        "title": "Source",
        "type": "string",
    }


def step_bad_settings_give_problems_and_bookmarks_need_no_query() -> None:
    cases: list[tuple[str, dict[str, JsonValue]]] = [
        ("youtube_transcript", {"language": ""}),
        ("github_repo_info", {"readme_max_chars": 5}),
        ("x_posts_fetch", {"source": "likes"}),
        ("write_file", {"extra": 1}),
    ]
    for item_id, bad in cases:
        signature = RESOLVER.function(item_id, bad)
        assert signature is not None
        assert signature.problems
    marks = RESOLVER.function("x_posts_fetch", {"source": "bookmarks"})
    assert marks is not None
    assert marks.inputs == []


def step_every_capability_item_is_in_the_library() -> None:
    assert set(SHAPES) <= set(LIBRARY)


def step_youtube_url_forms() -> None:
    vid = "dQw4w9WgXcQ"
    forms = [
        vid,
        f"https://www.youtube.com/watch?v={vid}",
        f"https://youtube.com/watch?v={vid}&t=30s",
        f"https://m.youtube.com/watch?v={vid}",
        f"https://youtu.be/{vid}?si=abc",
        f"https://www.youtube.com/shorts/{vid}",
        f"https://www.youtube.com/embed/{vid}",
        f"  https://youtu.be/{vid}  ",
    ]
    assert {video_id(SKILLS, form) for form in forms} == {vid}
    for bad in ("", "https://example.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/short", "nope"):
        with pytest.raises(NodeError, match="cannot read a YouTube video ID"):
            video_id(SKILLS, bad)
    with pytest.raises(NodeError, match=r"script .* is missing"):
        video_id(Path("/nonexistent"), vid)


def step_github_repo_forms() -> None:
    want = ("astral-sh", "uv")
    for form in (
        "astral-sh/uv",
        "https://github.com/astral-sh/uv",
        "https://github.com/astral-sh/uv/",
        "http://www.github.com/astral-sh/uv.git",
        "github.com/astral-sh/uv/tree/main/crates",
        "https://github.com/astral-sh/uv?tab=readme",
        "git@github.com:astral-sh/uv.git",
        " astral-sh/uv ",
    ):
        assert parse_repo(form) == want
    assert parse_repo("ggerganov/llama.cpp") == ("ggerganov", "llama.cpp")
    for bad in ("", "uv", "a/b/c", "https://gitlab.com/a/b", "https://github.com/a", "a/.."):
        with pytest.raises(NodeError, match="not owner/name or a GitHub URL"):
            parse_repo(bad)


def step_x_targets() -> None:
    assert x_target("bookmarks", "") == "bookmarks"
    assert x_target("search", " local LLMs ") == "local LLMs"
    assert x_target("user", "@someone") == "https://x.com/someone"
    assert x_target("user", "someone_1") == "https://x.com/someone_1"
    for bad in (" ", "a b", "x" * 16, "../x"):
        with pytest.raises(NodeError, match="Input query"):
            x_target("user", bad)
    with pytest.raises(NodeError, match="Input query"):
        x_target("search", " ")


def step_path_safety_refuses_escapes(tmp_path: Path) -> None:
    folder = tmp_path / "run"
    folder.mkdir()
    (tmp_path / "secret.txt").write_text("s")
    (folder / "link").symlink_to(tmp_path)
    for bad in (
        "",
        "  ",
        "/etc/passwd",
        "\\windows",
        "C:\\x",
        "~/x",
        "../secret.txt",
        "a/../../secret.txt",
        "a\\..\\..\\secret.txt",
        ".",
        "a/..",
        "link/secret.txt",
        "x\x00y",
    ):
        with pytest.raises(NodeError, match="Input path"):
            safe_path(folder, bad)
    target, shown = safe_path(folder, "notes/./a b.md")
    assert (target, shown) == (folder.resolve() / "notes" / "a b.md", "notes/a b.md")


def step_write_then_read_in_the_run_folder_and_refusals(host: HostSettings) -> None:
    wrote = run_item("write_file", {}, {"path": "notes/a.md", "content": "héllo"})
    assert wrote.error is None
    assert wrote.outputs == {"path": "notes/a.md"}
    folder = host.runs_dir.resolve() / "workflow" / "run-1"
    assert (folder / "notes" / "a.md").read_text(encoding="utf-8") == "héllo"
    read = run_item("read_file", {}, {"path": "notes/a.md"})
    assert read.outputs == {"content": "héllo"}
    other = run_item("read_file", {}, {"path": "notes/a.md"}, run_id="run-2")
    assert other.error is not None
    assert "does not exist in the run folder" in other.error
    refusals: list[tuple[str, dict[str, JsonValue], str]] = [
        ("write_file", {"path": "../x", "content": "c"}, "leaves the run folder"),
        ("write_file", {"path": "/srv/x", "content": "c"}, "is not relative"),
        ("read_file", {"path": "../run-1/notes/a.md"}, "leaves the run folder"),
        ("write_file", {"path": "notes", "content": "c"}, "notes is a folder"),
    ]
    for item, values, message in refusals:
        record = run_item(item, {}, values)
        assert record.status == "failed"
        assert record.error
        assert message in record.error
    (folder / "bin.dat").write_bytes(b"\xff\xfe")
    binary = run_item("read_file", {}, {"path": "bin.dat"})
    assert binary.error is not None
    assert "is not UTF-8 text" in binary.error


REPO_JSON = (
    '{"description": null, "stargazers_count": 42, "language": "Rust",'
    ' "topics": ["a", "b"], "other": 1}'
)
LOGIN = "X needs your logged-in Chrome session"


def step_youtube_errors_map_to_clear_reasons(host: HostSettings) -> None:
    vid = "abcdefghijk"
    disabled = transcript_error(vid, TranscriptsDisabled(vid))
    assert str(disabled) == f"YouTube gave no transcript for {vid}: the video has no transcript."
    odd = transcript_error(vid, ValueError("boom\nmore"))
    assert str(odd) == f"YouTube gave no transcript for {vid}: ValueError: boom."
    assert read_title(vid, httpx.Response(200, json={"title": "T"})) == "T"
    with pytest.raises(NodeError, match="YouTube answered 401 for the title"):
        read_title(vid, httpx.Response(401))
    with pytest.raises(NodeError, match="YouTube sent no title"):
        read_title(vid, httpx.Response(200, json={"title": 5}))
    bad = run_item("youtube_transcript", {}, {"url": "https://example.com/x"})
    assert bad.error is not None
    assert "cannot read a YouTube video ID" in bad.error


def step_github_replies_map_to_the_repo_and_to_clear_errors() -> None:
    repo = read_repo(REPO_JSON, Reply(200, "R" * 300), 100)
    assert repo == Repo(
        description="", stars=42, language="Rust", topics=["a", "b"], readme="R" * 100
    )
    assert read_repo(REPO_JSON, Reply(404, ""), 100).readme == ""
    check_reply(Reply(200, ""), "repo o/n")
    with pytest.raises(NodeError) as missing:
        check_reply(Reply(404, ""), "repo o/n")
    assert str(missing.value) == "GitHub has no repo o/n, or it is private."
    with pytest.raises(NodeError, match=r"The rate limit may be used up\."):
        check_reply(Reply(403, ""), "repo o/n")
    with pytest.raises(NodeError, match="GitHub answered 500 for the README of o/n"):
        check_reply(Reply(500, ""), "the README of o/n")
    with pytest.raises(NodeError, match="unknown shape"):
        read_repo("[]", Reply(200, ""), 100)


def step_x_harvest_text_maps_to_posts_or_to_the_login_error() -> None:
    assert read_harvest("# X.com Harvest: tea\n@alice: first post\n") == "@alice: first post"
    for wall in ("Sign in to X", "", "Harvested from host Chrome\n"):
        with pytest.raises(NodeError) as refused:
            read_harvest(wall)
        assert str(refused.value) == f"{LOGIN}. X showed no posts."


def step_embed_reads_the_reply_and_refuses_bad_input(host: HostSettings) -> None:
    vector, usage = read_embedding(
        b'{"data": [{"embedding": [0.5, -1]}], "usage": {"prompt_tokens": 3}}'
    )
    assert vector == [0.5, -1.0]
    assert usage is not None
    assert (usage.input_tokens, usage.total_tokens) == (3, 3)
    with pytest.raises(NodeError, match="unknown shape"):
        read_embedding(b'{"data": 5}')
    with pytest.raises(NodeError, match="no embedding vector"):
        read_embedding(b'{"data": []}')
    nokey = host.model_copy(update={"litellm_api_key": None})
    with pytest.raises(NodeError, match="LITELLM_MASTER_KEY is not set"):
        asyncio.run(call_embed(nokey, "hi"))
    empty = run_item("embed", {}, {"text": "  "})
    assert empty.error == "Node n1: Input text: the text is empty."
