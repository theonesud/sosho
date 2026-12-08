import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from agent_fixtures import FIELDS, agent, write_skill
from pydantic import JsonValue
from runner_support import install_store

from backend.common.paths import REPO_ROOT
from backend.database.workflow.records import NodeRunRecord, RunRecord, Usage
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.engine.node_context import NodeContext
from backend.packages.workflow.engine.paths import log_folder, run_folder
from backend.packages.workflow.host.agent.decision import (
    DirectRequest,
    read_completion,
    request_body,
)
from backend.packages.workflow.host.agent.executor import record_events
from backend.packages.workflow.host.agent.pi import (
    FINAL_PROMPT,
    FORMAT_ENV,
    Session,
    build_argv,
    build_env,
    needs_final_turn,
    selected_tools,
    skill_paths,
)
from backend.packages.workflow.host.agent.pi_stream import PiStream, step_line
from backend.packages.workflow.host.agent.prompts import (
    parse_outputs,
    render_prompts,
    response_format,
)
from backend.packages.workflow.host.agent.tool_catalog import dump_argv
from backend.packages.workflow.host.gate import RoleGate, role_limits
from backend.packages.workflow.host.settings import HostSettings
from backend.packages.workflow.library.tools import parse_tools


def settings_for(tmp_path: Path, **more: object) -> HostSettings:
    return HostSettings.model_validate(
        {"repo_root": REPO_ROOT, "runs_dir": tmp_path / "runs", "skills_dir": tmp_path, **more}
    )


def step_prompts_fill_placeholders_in_both_prompts_and_refuse_an_empty_user_prompt() -> None:
    node = agent("main", [], system_prompt="You are {word}.", user_prompt="Say {word} {n}")
    assert render_prompts(node, {"word": "hi", "n": 2}) == ("You are hi.", "Say hi 2")
    with pytest.raises(NodeError, match="user prompt is empty"):
        render_prompts(agent("main", [], user_prompt="  "), {})


def step_decision_request_carries_a_strict_json_schema_for_the_output_fields() -> None:
    expected_schema: dict[str, JsonValue] = {
        "type": "object",
        "properties": {
            "label": {"type": "string", "enum": ["yes", "no"]},
            "detail": {
                "type": "object",
                "properties": {"why": {"type": "string"}},
                "required": ["why"],
                "additionalProperties": False,
            },
            "score": {"type": "number"},
        },
        "required": ["label", "detail", "score"],
        "additionalProperties": False,
    }
    expected: dict[str, JsonValue] = {
        "type": "json_schema",
        "json_schema": {"name": "outputs", "strict": True, "schema": expected_schema},
    }
    assert response_format(FIELDS) == expected
    body = request_body(DirectRequest("decision", "Be brief.", "Say hi", expected))
    assert body == {
        "model": "decision",
        "messages": [
            {"role": "system", "content": "Be brief."},
            {"role": "user", "content": "Say hi"},
        ],
        "response_format": expected,
    }
    messages = request_body(DirectRequest("decision", "", "Say hi", expected))["messages"]
    assert isinstance(messages, list)
    assert len(messages) == 1


def step_parse_outputs_reads_json_fenced_json_and_free_text() -> None:
    assert parse_outputs(' {"label": "yes", "score": 2} ', FIELDS, "x") == {
        "label": "yes",
        "score": 2,
    }
    assert parse_outputs('```json\n{"score": 1}\n```', FIELDS, "x") == {"score": 1}
    assert parse_outputs("  The answer.\n", [], "research") == {"research": "The answer."}
    with pytest.raises(NodeError, match="not JSON"):
        parse_outputs("plain words", FIELDS, "x")
    with pytest.raises(NodeError, match="not an object"):
        parse_outputs("[1, 2]", FIELDS, "x")


def step_pi_argv_selects_role_skills_tools_prompts_and_extensions(tmp_path: Path) -> None:
    skill = write_skill(tmp_path, "web-research")
    settings = settings_for(tmp_path)
    node = agent("local-uncensored", FIELDS, skills=["web-research"], tools=["bash"])
    assert selected_tools(node) == ["bash", "read"]
    argv = build_argv(settings, node, "Be brief.", "Say hi")
    assert argv[0].endswith("bin/pi-launcher.sh")
    assert argv[1:9] == [
        "--raw",
        "-p",
        "--no-session",
        "--mode",
        "json",
        "--provider",
        "litellm",
        "--model",
    ]
    assert argv[9] == "local-uncensored"
    assert ["--skill", str(skill)] == argv[argv.index("--skill") : argv.index("--skill") + 2]
    assert argv[argv.index("--tools") + 1] == "bash,read"
    assert argv[argv.index("--system-prompt") + 1] == "Be brief."
    assert argv[-2:] == ["--", "Say hi"]
    assert sum(1 for a in argv if a == "-e") == 3
    assert "--no-skills" in argv
    bare = build_argv(settings, agent("main", []), "", "Hi")
    assert "--no-tools" in bare
    assert "--system-prompt" not in bare
    with pytest.raises(NodeError, match="Skill ghost was not found"):
        skill_paths(settings, agent("main", [], skills=["ghost"]))


def step_tool_and_skill_nodes_with_fields_run_a_free_turn_then_a_forced_final_turn(
    tmp_path: Path,
) -> None:
    skill = write_skill(tmp_path, "web-research")
    settings = settings_for(tmp_path)
    session = tmp_path / "session"
    expected = response_format(FIELDS)
    with_tools = agent("local-uncensored", FIELDS, tools=["read"])
    with_skill = agent("local-uncensored", FIELDS, skills=["web-research"])
    plain = agent("local-uncensored", FIELDS)
    assert [needs_final_turn(n) for n in (with_tools, with_skill, plain)] == [True, True, False]
    assert not needs_final_turn(agent("local-uncensored", [], tools=["read"]))
    for node in (with_tools, with_skill):
        first = build_argv(settings, node, "Sys", "Do it", Session(session))
        last = build_argv(settings, node, "Sys", FINAL_PROMPT, Session(session, True))
        assert "--no-session" not in first
        assert first[first.index("--session-dir") + 1] == str(session)
        assert "--continue" not in first
        assert "--no-tools" not in first
        assert first[-2:] == ["--", "Do it"]
        assert "--continue" in last
        assert last[last.index("--session-dir") + 1] == str(session)
        assert "--no-tools" in last
        assert "--tools" not in last
        assert "--skill" not in last
        assert last[-2:] == ["--", FINAL_PROMPT]
        assert FORMAT_ENV not in build_env(settings, node, None)
        final_env = build_env(settings, node, expected)
        assert json.loads(final_env[FORMAT_ENV]) == expected
    assert str(skill) in build_argv(settings, with_skill, "", "Hi", Session(session))
    one_turn = build_argv(settings, plain, "", "Hi")
    assert "--no-session" in one_turn
    assert "--continue" not in one_turn


def step_tool_catalog_start_up_run_names_the_local_uncensored_role(
    tmp_path: Path,
) -> None:
    argv = dump_argv(settings_for(tmp_path))
    assert argv[argv.index("--provider") + 1] == "litellm"
    assert argv[argv.index("--model") + 1] == "local-uncensored"
    assert "main" not in argv
    assert argv[-2:] == ["--", "list tools"]


def step_work_folder_is_one_folder_for_each_run_and_stays_inside_the_runs_folder(
    tmp_path: Path,
) -> None:
    runs = tmp_path / "runs"
    assert run_folder(runs, "abc") == run_folder(runs, "abc") == runs.resolve() / "workflow" / "abc"
    assert run_folder(runs, "../x").parent == runs.resolve() / "workflow"
    assert log_folder(runs, "abc", "n1", 2) == runs.resolve() / "workflow" / "logs" / "abc" / "n1-2"


def step_role_gate_runs_at_most_the_role_concurrency_at_one_time() -> None:
    limits = role_limits(REPO_ROOT / "models.yaml")
    assert (limits["local-uncensored"], limits["decision"]) == (1, 4)
    gate = RoleGate({"slow": 1, "wide": 2})
    live = {"slow": 0, "wide": 0, "peak_slow": 0, "peak_wide": 0}

    async def work(role: str) -> None:
        async with gate.hold(role):
            live[role] += 1
            live[f"peak_{role}"] = max(live[f"peak_{role}"], live[role])
            await asyncio.sleep(0.02)
            live[role] -= 1

    async def main() -> None:
        await asyncio.gather(*[work("slow") for _ in range(3)], *[work("wide") for _ in range(5)])

    asyncio.run(main())
    assert (live["peak_slow"], live["peak_wide"]) == (1, 2)


def step_tool_catalog_text_parses_and_an_empty_catalog_is_an_empty_list() -> None:
    assert parse_tools(None) == []
    tools = parse_tools('[{"name": "bash", "description": "Run."}]')
    assert [(t.name, t.description) for t in tools] == [("bash", "Run.")]


GOLDEN_STREAM = Path(__file__).parent / "golden" / "pi_stream.jsonl"


def golden_lines() -> list[bytes]:
    return GOLDEN_STREAM.read_bytes().splitlines(keepends=True)


def golden_events() -> list[dict[str, JsonValue]]:
    found: list[dict[str, JsonValue]] = []
    for raw in golden_lines():
        try:
            loaded: JsonValue = json.loads(raw)
        except ValueError:
            continue
        if isinstance(loaded, dict):
            found.append(loaded)
    return found


def step_direct_reader_gives_text_and_usage_and_refuses_an_unknown_shape() -> None:
    body = json.dumps(
        {
            "choices": [{"message": {"content": '{"label": "yes"}'}}],
            "usage": {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9},
        }
    ).encode()
    result = read_completion(body, 0.002)
    assert result.text == '{"label": "yes"}'
    assert result.usage == Usage(input_tokens=7, output_tokens=2, total_tokens=9, cost=0.002)
    with pytest.raises(NodeError, match="unknown shape"):
        read_completion(b"{}", None)
    with pytest.raises(NodeError, match="no message text"):
        read_completion(b'{"choices": []}', None)


def step_pi_stream_turns_the_golden_stream_into_progress_events_usage_and_text() -> None:
    lines = golden_lines()
    held = PiStream(clock=lambda: 0.0, interval=1.0)
    held_events = [e for raw in lines for e in held.feed(raw)]
    steps = [e.outputs["line"] for e in held_events if e.kind == "agent_step"]
    tools = [e["toolName"] for e in golden_events() if e["type"] == "tool_execution_start"]
    assert len(steps) == len(tools)
    assert all(str(line).startswith(("tool: ", "skill: ")) for line in steps)
    assert len([e for e in held_events if e.kind == "agent_text"]) == 1
    assert [e.kind for e in held.finish()] == ["agent_text"]
    ticks = iter(range(0, 10_000, 5))
    open_stream = PiStream(clock=lambda: float(next(ticks)), interval=1.0)
    open_events = [e for raw in lines for e in open_stream.feed(raw)] + open_stream.finish()
    texts = [e.outputs["text"] for e in open_events if e.kind == "agent_text"]
    assert texts[-1] == open_stream.final_text
    final = PiStream(clock=lambda: 0.0)
    for raw in lines:
        final.feed(raw)
    assert (final.ended, final.stop_reason) == (True, "stop")
    assert final.dropped == len([raw for raw in lines if not raw.startswith(b"{")])
    assert final.usage() is not None


def step_stream_events_save_to_the_store_with_the_node_status_event_shape(
    tmp_path: Path,
) -> None:
    store = WorkflowStore(f"sqlite:///{tmp_path / 'f.sqlite'}")
    store.create_tables()
    install_store(store)
    now = datetime.now(UTC)
    context = NodeContext("run1", "writer", 2, now)
    stream = PiStream(clock=lambda: 0.0)
    events = [e for raw in golden_lines() for e in stream.feed(raw)] + stream.finish()
    asyncio.run(record_events(context, events))
    stored = store.events_after("run1", 0)
    assert [e.seq for e in stored] == sorted(e.seq for e in stored)
    assert {(e.run_id, e.node_id, e.attempt, e.status) for e in stored} == {
        ("run1", "writer", 2, "running")
    }
    assert [(e.kind, e.outputs) for e in stored] == [(e.kind, e.outputs) for e in events]
    assert all(e.started_at is not None for e in stored)
    usage = Usage(input_tokens=1, output_tokens=2, total_tokens=3, cost=None)
    record = NodeRunRecord(
        id="run1:writer:2",
        run_id="run1",
        node_id="writer",
        attempt=2,
        status="done",
        usage=usage,
        started_at=now,
        finished_at=now,
    )
    store.begin_run(
        RunRecord(id="run1", workflow_id="w", version=1, status="running", started_at=now)
    )
    store.save_node_run(record)
    detail = store.read_run("run1")
    assert detail is not None
    assert detail.node_runs[0].usage == record.usage
    store.forget_runs(["run1"])
    assert store.read_run("run1") is None
    assert store.events_after("run1", 0) == []
    store.close()


def step_stream_text_keeps_only_the_latest_message_and_step_lines_are_cut() -> None:
    lines = golden_lines()
    stream = PiStream(clock=lambda: 0.0)
    starts = [raw for raw in lines if b'"message_start"' in raw and b'"role":"assistant"' in raw]
    first_delta = next(raw for raw in lines if b'"text_delta"' in raw)
    stream.feed(starts[0])
    stream.feed(first_delta)
    assert stream.text != ""
    stream.feed(starts[0])
    assert stream.text == ""
    spaced: dict[str, JsonValue] = {"command": "ls   -la\n/tmp"}
    assert step_line("bash", spaced) == "tool: bash ls -la /tmp"
    skill_file: dict[str, JsonValue] = {"path": "/skills/web-research/SKILL.md"}
    assert step_line("read", skill_file) == "skill: web-research"
    long: dict[str, JsonValue] = {"command": "x" * 300}
    assert step_line("bash", long).endswith("...")
    failed = PiStream(clock=lambda: 0.0)
    error_end = json.dumps(
        {
            "type": "agent_end",
            "messages": [
                {
                    "role": "assistant",
                    "content": [],
                    "stopReason": "error",
                    "errorMessage": "boom",
                }
            ],
        }
    )
    failed.feed(error_end.encode())
    assert (failed.stop_reason, failed.error_message, failed.usage()) == ("error", "boom", None)
