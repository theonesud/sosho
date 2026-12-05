import asyncio
import json
import os
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from agent_fixtures import FIELDS, agent, assistant, delta, fake_stream, line, write_skill
from pydantic import JsonValue, SecretStr
from runner_support import convert, end_node, start_node
from sosho_flow import FlowStore, NodeRunRecord, RunRecord, install_store
from sosho_flow.agent_direct import DirectRequest, read_completion, request_body
from sosho_flow.agent_direct import call_litellm as call_direct
from sosho_flow.agent_executor import record_events
from sosho_flow.agent_gate import RoleGate, role_limits
from sosho_flow.agent_pi import (
    FINAL_PROMPT,
    FORMAT_ENV,
    Session,
    build_argv,
    build_env,
    needs_final_turn,
    selected_tools,
    skill_paths,
)
from sosho_flow.agent_stream import PiStream, step_line
from sosho_flow.agent_text import parse_outputs, render_prompts, response_format
from sosho_flow.agent_tools import dump_argv
from sosho_flow.catalog import parse_tools
from sosho_flow.config import HOST_QUEUE, REPO_ROOT
from sosho_flow.errors import NodeError
from sosho_flow.host_settings import HostSettings
from sosho_flow.node_context import NodeContext
from sosho_flow.queues import queue_for
from sosho_flow.records import Usage
from sosho_flow.run_folder import log_folder, run_folder

EXTENSION = REPO_ROOT / ".pi" / "extensions" / "flow" / "src" / "index.ts"
HARNESS = """
const mod = await import(process.argv[1]);
const handlers = {};
mod.default({
  on: (name, handler) => { handlers[name] = handler; },
  getAllTools: () => [{ name: "read", description: "Read a file.\\nMore text." }],
});
const [event, payload] = [process.argv[2], process.argv[3]];
const result = handlers[event]({ payload: payload ? JSON.parse(payload) : undefined }, {});
console.log(JSON.stringify(result ?? null));
"""


def settings_for(tmp_path: Path, **more: object) -> HostSettings:
    return HostSettings.model_validate(
        {"repo_root": REPO_ROOT, "runs_dir": tmp_path / "runs", "skills_dir": tmp_path, **more}
    )


def test_prompts_fill_placeholders_in_both_prompts_and_refuse_an_empty_user_prompt() -> None:
    node = agent("main", [], system_prompt="You are {word}.", user_prompt="Say {word} {n}")
    assert render_prompts(node, {"word": "hi", "n": 2}) == ("You are hi.", "Say hi 2")
    with pytest.raises(NodeError, match="user prompt is empty"):
        render_prompts(agent("main", [], user_prompt="  "), {})


def test_decision_request_carries_a_strict_json_schema_for_the_output_fields() -> None:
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


def test_parse_outputs_reads_json_fenced_json_and_free_text() -> None:
    assert parse_outputs(' {"label": "yes", "score": 2} ', FIELDS) == {"label": "yes", "score": 2}
    assert parse_outputs('```json\n{"score": 1}\n```', FIELDS) == {"score": 1}
    assert parse_outputs("  The answer.\n", []) == {"answer": "The answer."}
    with pytest.raises(NodeError, match="not JSON"):
        parse_outputs("plain words", FIELDS)
    with pytest.raises(NodeError, match="not an object"):
        parse_outputs("[1, 2]", FIELDS)


def _node_output(event: str, payload: str | None, env: dict[str, str]) -> str:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    argv = [node, "--input-type=module", "-e", HARNESS, EXTENSION.as_uri(), event]
    done = subprocess.run(  # noqa: S603
        [*argv, payload or ""], env=env, capture_output=True, text=True, check=False, timeout=60
    )
    assert done.returncode == 0, done.stderr
    return done.stdout.strip()


def test_pi_extension_adds_the_response_format_only_to_a_request_without_tools(
    tmp_path: Path,
) -> None:
    fields_node = agent("main", FIELDS)
    env = build_env(settings_for(tmp_path), fields_node, response_format(FIELDS))
    expected = json.loads(env[FORMAT_ENV])
    plain = {"model": "m", "messages": [{"role": "user", "content": "hi"}]}
    found = json.loads(_node_output("before_provider_request", json.dumps(plain), env))
    assert found == {**plain, "response_format": expected}
    assert expected["json_schema"]["strict"] is True
    with_tools = {**plain, "tools": [{"type": "function"}]}
    assert _node_output("before_provider_request", json.dumps(with_tools), env) == "null"
    free_env = build_env(settings_for(tmp_path), agent("main", []), None)
    assert FORMAT_ENV not in free_env
    assert _node_output("before_provider_request", json.dumps(plain), free_env) == "null"


def test_pi_extension_writes_the_tool_list_and_stops_when_asked(tmp_path: Path) -> None:
    target = tmp_path / "tools.json"
    env = {**os.environ, "SOSHO_FLOW_TOOLS_FILE": str(target)}
    _node_output("session_start", None, env)
    assert json.loads(target.read_text()) == [{"name": "read", "description": "Read a file."}]


def test_pi_stream_turns_a_fake_pi_stream_into_progress_events_usage_and_text() -> None:
    ticks = iter([0.0, 0.2, 5.0, 5.1, 5.2, 5.3])
    stream = PiStream(clock=lambda: next(ticks), interval=1.0)
    events = [e for raw in fake_stream('{"x": 1}') for e in stream.feed(raw)]
    events += stream.finish()
    assert [(e.kind, e.outputs) for e in events] == [
        ("agent_text", {"text": "Hel"}),
        ("agent_step", {"line": "tool: bash ls -la /tmp"}),
        ("agent_step", {"line": "skill: web-research"}),
        ("agent_text", {"text": '{"x": 1}'}),
    ]
    assert (stream.ended, stream.stop_reason, stream.final_text) == (True, "stop", '{"x": 1}')
    assert stream.dropped == 1
    assert stream.usage() == Usage(input_tokens=10, output_tokens=5, total_tokens=15, cost=0.25)
    assert step_line("bash", {"command": "x" * 300}).endswith("...")
    failed = PiStream()
    bad = assistant("", stopReason="error", errorMessage="boom")
    failed.feed(line(type="agent_end", messages=[bad]))
    assert (failed.stop_reason, failed.error_message, failed.usage()) == ("error", "boom", None)


def test_progress_events_use_the_node_status_event_shape(tmp_path: Path) -> None:
    store = FlowStore(f"sqlite:///{tmp_path / 'f.sqlite'}")
    store.create_tables()
    install_store(store)
    now = datetime.now(UTC)
    context = NodeContext("run1", "writer", 2, now)
    stream = PiStream(clock=lambda: 0.0)
    events = [e for raw in fake_stream("ok") for e in stream.feed(raw)] + stream.finish()
    asyncio.run(record_events(context, events))
    stored = store.events_after("run1", 0)
    assert [e.seq for e in stored] == sorted(e.seq for e in stored)
    assert {(e.run_id, e.node_id, e.attempt, e.status) for e in stored} == {
        ("run1", "writer", 2, "running")
    }
    assert [(e.kind, e.outputs) for e in stored][:2] == [
        ("agent_text", {"text": "Hel"}),
        ("agent_step", {"line": "tool: bash ls -la /tmp"}),
    ]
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
    started = RunRecord(id="run1", workflow_id="w", version=1, status="running", started_at=now)
    store.begin_run(started)
    store.save_node_run(record)
    detail = store.read_run("run1")
    assert detail is not None
    assert detail.node_runs[0].usage == record.usage
    store.close()


def test_queue_routing_sends_only_agent_nodes_to_the_host_queue() -> None:
    assert queue_for(agent("main", [])) == HOST_QUEUE == "flow_host"
    assert queue_for(agent("decision", FIELDS)) == HOST_QUEUE
    others = [start_node(), end_node(), convert("c", "number", "text")]
    assert [queue_for(node) for node in others] == [None, None, None]


def test_pi_argv_selects_role_skills_tools_prompts_and_extensions(tmp_path: Path) -> None:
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


def test_tool_and_skill_nodes_with_fields_run_a_free_turn_then_a_forced_final_turn(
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
        payload = json.dumps({"model": "m", "messages": []})
        found = json.loads(_node_output("before_provider_request", payload, final_env))
        assert found["response_format"] == expected
    assert str(skill) in build_argv(settings, with_skill, "", "Hi", Session(session))
    one_turn = build_argv(settings, plain, "", "Hi")
    assert "--no-session" in one_turn
    assert "--continue" not in one_turn


def test_tool_catalog_start_up_run_names_the_local_decision_role_and_no_tools_file(
    tmp_path: Path,
) -> None:
    argv = dump_argv(settings_for(tmp_path))
    assert argv[argv.index("--provider") + 1] == "litellm"
    assert argv[argv.index("--model") + 1] == "decision"
    assert "main" not in argv
    assert argv[-2:] == ["--", "list tools"]


def test_work_folder_is_one_folder_for_each_run_and_stays_inside_the_runs_folder(
    tmp_path: Path,
) -> None:
    runs = tmp_path / "runs"
    assert run_folder(runs, "abc") == run_folder(runs, "abc") == runs.resolve() / "flow" / "abc"
    assert run_folder(runs, "../x").parent == runs.resolve() / "flow"
    assert log_folder(runs, "abc", "n1", 2) == runs.resolve() / "flow" / "logs" / "abc" / "n1-2"


def test_role_gate_runs_at_most_the_role_concurrency_at_one_time() -> None:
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


def test_direct_call_posts_to_litellm_and_reads_text_usage_and_cost(tmp_path: Path) -> None:
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        body = {
            "choices": [{"message": {"content": '{"label": "yes"}'}}],
            "usage": {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9},
        }
        return httpx.Response(200, json=body, headers={"x-litellm-response-cost": "0.002"})

    settings = settings_for(tmp_path, litellm_base_url="http://litellm.test/v1")
    settings = settings.model_copy(update={"litellm_api_key": SecretStr("k" * 20)})
    request = DirectRequest("decision", "", "hi", response_format(FIELDS))

    async def main() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            result = await call_direct(settings, request, client)
            assert result.text == '{"label": "yes"}'
            assert result.usage == Usage(
                input_tokens=7, output_tokens=2, total_tokens=9, cost=0.002
            )
            with pytest.raises(NodeError, match="unknown shape"):
                read_completion(b"{}", None)

    asyncio.run(main())
    assert str(seen[0].url) == "http://litellm.test/v1/chat/completions"
    assert seen[0].headers["authorization"] == "Bearer " + "k" * 20
    assert json.loads(seen[0].content)["response_format"]["json_schema"]["strict"] is True


def test_tool_catalog_text_parses_and_an_empty_catalog_is_an_empty_list() -> None:
    assert parse_tools(None) == []
    tools = parse_tools('[{"name": "bash", "description": "Run."}]')
    assert [(t.name, t.description) for t in tools] == [("bash", "Run.")]


def test_delta_helper_and_stream_text_keep_only_the_latest_message() -> None:
    stream = PiStream(clock=lambda: 0.0)
    first: dict[str, JsonValue] = {"role": "assistant", "content": []}
    for raw in (line(type="message_start", message=first), delta("one")):
        stream.feed(raw)
    stream.feed(line(type="message_start", message=first))
    assert stream.text == ""
