from pathlib import Path

import pytest
from capability_support import SKILLS, host, run_item
from pydantic import JsonValue
from runner_support import RESOLVER
from sosho_flow import (
    FunctionNode,
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
)
from sosho_flow.cap_files import safe_path
from sosho_flow.cap_github import parse_repo
from sosho_flow.cap_x import x_target
from sosho_flow.cap_youtube import video_id
from sosho_flow.catalog import library_items
from sosho_flow.config import HOST_QUEUE
from sosho_flow.errors import NodeError
from sosho_flow.functions import LIBRARY
from sosho_flow.host_settings import HostSettings
from sosho_flow.queues import queue_for

__all__ = ["host"]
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


def test_each_item_has_the_typed_signature_and_a_settings_schema() -> None:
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
        assert signature.template_settings == []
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


def test_bad_settings_give_problems_and_bookmarks_need_no_query() -> None:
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


def test_each_item_goes_to_the_queue_it_needs() -> None:
    def node(item: str) -> FunctionNode:
        return FunctionNode.model_validate({"id": "n", "settings": {"item": item, "settings": {}}})

    for item_id in SHAPES:
        assert queue_for(node(item_id)) == HOST_QUEUE
    assert queue_for(node("make_list")) is None
    assert queue_for(node("convert_type")) is None
    assert set(SHAPES) <= set(LIBRARY)


def test_youtube_url_forms() -> None:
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


def test_github_repo_forms() -> None:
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


def test_x_targets() -> None:
    assert x_target("bookmarks", "") == "bookmarks"
    assert x_target("search", " local LLMs ") == "local LLMs"
    assert x_target("user", "@someone") == "https://x.com/someone"
    assert x_target("user", "someone_1") == "https://x.com/someone_1"
    for bad in (" ", "a b", "x" * 16, "../x"):
        with pytest.raises(NodeError, match="Input query"):
            x_target("user", bad)
    with pytest.raises(NodeError, match="Input query"):
        x_target("search", " ")


def test_path_safety_refuses_escapes(tmp_path: Path) -> None:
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


def test_write_then_read_in_the_run_folder_and_refusals(host: HostSettings) -> None:
    wrote = run_item("write_file", {}, {"path": "notes/a.md", "content": "héllo"})
    assert wrote.error is None
    assert wrote.outputs == {"path": "notes/a.md"}
    folder = host.runs_dir.resolve() / "flow" / "run-1"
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


def test_files_refuse_outside_the_host_worker() -> None:
    record = run_item("write_file", {}, {"path": "a", "content": "c"})
    assert record.error == "Node n1: The item write_file runs only in the flow host worker."
