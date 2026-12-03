import asyncio
import re
import time
from datetime import UTC, datetime
from pathlib import Path

from pydantic import JsonValue

from sosho_flow import host_runtime, node_context, runtime
from sosho_flow.agent_direct import DirectRequest, call_litellm
from sosho_flow.agent_pi import (
    FINAL_PROMPT,
    SESSION_FOLDER,
    PiRun,
    Session,
    build_argv,
    build_env,
    needs_final_turn,
    run_pi,
    skill_paths,
)
from sosho_flow.agent_stream import AgentEvent, PiStream
from sosho_flow.agent_text import parse_outputs, render_prompts, response_format
from sosho_flow.errors import NodeError
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.model import AgentNode, Node
from sosho_flow.node_context import NodeContext
from sosho_flow.records import EventRecord

DECISION_ROLE = "decision"
UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


def _safe(name: str) -> str:
    return UNSAFE.sub("_", name).lstrip(".") or "_"


def _inside(root: Path, *parts: str) -> Path:
    base = root.expanduser().resolve()
    path = base.joinpath("flow", *(_safe(part) for part in parts))
    if not path.is_relative_to(base):
        raise NodeError(f"The folder {path} is outside {base}.")
    return path


def run_folder(runs_dir: Path, run_id: str) -> Path:
    return _inside(runs_dir, run_id)


def log_folder(runs_dir: Path, run_id: str, node_id: str, attempt: int) -> Path:
    return _inside(runs_dir, "logs", run_id, f"{node_id}-{attempt}")


async def record_events(context: NodeContext, events: list[AgentEvent]) -> None:
    store = runtime.current()
    for item in events:
        progress = EventRecord(
            seq=0,
            run_id=context.run_id,
            node_id=context.node_id,
            attempt=context.attempt,
            kind=item.kind,
            status="running",
            outputs=item.outputs,
            started_at=datetime.now(UTC),
        )
        await asyncio.to_thread(store.add_progress, progress)


async def _pi_turn(run: PiRun, parser: PiStream, context: NodeContext) -> None:
    async def emit(events: list[AgentEvent]) -> None:
        await record_events(context, events)

    await run_pi(run, parser, emit)
    await emit(parser.finish())
    if not parser.ended:
        raise NodeError("pi ended without an agent_end event.")
    if parser.stop_reason == "error":
        raise NodeError(f"pi model error: {parser.error_message or 'unknown'}")


async def _run_pi_node(
    host: HostRuntime, node: AgentNode, context: NodeContext, system: str, user: str
) -> str:
    settings = host.settings
    folder = run_folder(settings.runs_dir, context.run_id)
    await asyncio.to_thread(folder.mkdir, parents=True, exist_ok=True)
    format_json = (
        response_format(node.settings.output_fields) if node.settings.output_fields else None
    )
    log_dir = log_folder(settings.runs_dir, context.run_id, context.node_id, context.attempt)
    skill_paths(settings, node)
    two_turns = needs_final_turn(node)
    session_folder = log_dir / SESSION_FOLDER

    def session_for(final: bool) -> Session | None:
        return Session(session_folder, final) if two_turns else None

    def turn(final: bool) -> PiRun:
        text = FINAL_PROMPT if final else user
        use_format = format_json if final or not two_turns else None
        return PiRun(
            argv=build_argv(settings, node, system, text, session_for(final)),
            env=build_env(settings, node, use_format),
            cwd=folder,
            log_dir=log_dir,
            line_cap_bytes=settings.pi_line_cap_bytes,
        )

    parser = PiStream(clock=time.monotonic, interval=settings.text_interval_seconds)
    try:
        await _pi_turn(turn(False), parser, context)
        if two_turns:
            parser.ended = False
            await _pi_turn(turn(True), parser, context)
    finally:
        context.usage = parser.usage()
    return parser.final_text or ""


async def _run_decision(
    host: HostRuntime, node: AgentNode, context: NodeContext, system: str, user: str
) -> str:
    if not node.settings.output_fields:
        raise NodeError("The decision role needs output fields.")
    format_json = response_format(node.settings.output_fields)
    request = DirectRequest(DECISION_ROLE, system, user, format_json)
    result = await call_litellm(host.settings, request)
    context.usage = result.usage
    return result.text


class AgentExecutor:
    async def run(self, node: Node, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if not isinstance(node, AgentNode):
            raise NodeError("This is not an agent node.")
        context = node_context.current()
        if context is None:
            raise NodeError("An agent node needs a run.")
        host = host_runtime.current()
        system, user = render_prompts(node, inputs)
        role = node.settings.role
        async with host.gate.hold(role):
            if role == DECISION_ROLE:
                text = await _run_decision(host, node, context, system, user)
            else:
                text = await _run_pi_node(host, node, context, system, user)
        return parse_outputs(text, node.settings.output_fields)
