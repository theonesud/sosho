import asyncio
import contextlib
import json
import os
import signal
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.nodes import AgentNode
from backend.packages.workflow.host.agent.pi_stream import AgentEvent, PiStream
from backend.packages.workflow.host.settings import HostSettings

FORMAT_ENV = "SOSHO_WORKFLOW_RESPONSE_FORMAT"
TOOLS_FILE_ENV = "SOSHO_WORKFLOW_TOOLS_FILE"
ENV_ALLOWLIST = frozenset(
    {
        "PATH",
        "HOME",
        "LANG",
        "LC_ALL",
        "TERM",
        "TMPDIR",
        "SOSHO_ROOT",
        "LITELLM_BASE_URL",
        "LITELLM_MASTER_KEY",
        "PHOENIX_COLLECTOR_ENDPOINT",
        "PHOENIX_PROJECT_NAME",
    }
)
ENV_PREFIXES = ("PI_",)
KILL_WAIT_SECONDS = 5.0
DRAIN_GRACE_SECONDS = 1.0
STDERR_TAIL_BYTES = 2000
READ_TOOL = "read"
SESSION_FOLDER = "session"
FINAL_PROMPT = (
    "Give the final result now. Reply with only a JSON object in the required schema. "
    "Use the facts from this conversation."
)
ACTIVE: set["asyncio.subprocess.Process"] = set()
EmitEvents = Callable[[list[AgentEvent]], Awaitable[None]]


def base_env(settings: HostSettings) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if name in ENV_ALLOWLIST or name.startswith(ENV_PREFIXES)
    }
    env["PI_SKIP_WARMUP"] = "1"
    env["SOSHO_ROOT"] = str(settings.repo_root)
    env["SOSHO_PI_STATE"] = "root"
    return env


def selected_tools(node: AgentNode) -> list[str]:
    tools = list(node.settings.tools)
    if node.settings.skills and READ_TOOL not in tools:
        tools.append(READ_TOOL)
    return tools


def needs_final_turn(node: AgentNode) -> bool:
    return bool(node.settings.output_fields) and bool(selected_tools(node))


def skill_paths(settings: HostSettings, node: AgentNode) -> list[Path]:
    paths = [settings.skills_dir / name for name in node.settings.skills]
    for name, path in zip(node.settings.skills, paths, strict=True):
        if not (path / "SKILL.md").is_file():
            raise NodeError(f"Skill {name} was not found.")
    return paths


@dataclass(frozen=True)
class Session:
    folder: Path
    final: bool = False


def build_argv(
    settings: HostSettings,
    node: AgentNode,
    system: str,
    user: str,
    session: Session | None = None,
) -> list[str]:
    argv = [settings.pi_path(), "--raw", "-p"]
    final = session is not None and session.final
    if session is None:
        argv.append("--no-session")
    else:
        argv += ["--session-dir", str(session.folder)]
        if final:
            argv.append("--continue")
    argv += ["--mode", "json", "--provider", "litellm", "--model", node.settings.role]
    argv += ["--no-context-files", "--no-prompt-templates", "--no-skills"]
    for extension in settings.extension_paths():
        argv += ["-e", str(extension)]
    tools = [] if final else selected_tools(node)
    if not final:
        for path in skill_paths(settings, node):
            argv += ["--skill", str(path)]
    argv += ["--tools", ",".join(tools)] if tools else ["--no-tools"]
    if system:
        argv += ["--system-prompt", system]
    return [*argv, "--", user]


def build_env(
    settings: HostSettings, node: AgentNode, format_json: dict[str, JsonValue] | None
) -> dict[str, str]:
    env = base_env(settings)
    if format_json is not None and node.settings.output_fields:
        env[FORMAT_ENV] = json.dumps(format_json)
    return env


def _signal_group(proc: "asyncio.subprocess.Process", number: int) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(proc.pid, number)


def terminate_all() -> None:
    for proc in list(ACTIVE):
        if proc.returncode is None:
            _signal_group(proc, signal.SIGKILL)


@dataclass(frozen=True)
class PiRun:
    argv: list[str]
    env: dict[str, str]
    cwd: Path
    log_dir: Path
    line_cap_bytes: int


async def _read(
    stream: asyncio.StreamReader, run: PiRun, parser: PiStream, emit: EmitEvents
) -> None:
    log = await asyncio.to_thread((run.log_dir / "events.jsonl").open, "ab")
    try:
        while True:
            try:
                line = await stream.readline()
            except ValueError as error:
                raise NodeError("A pi output line is above the size cap.") from error
            if not line:
                return
            await asyncio.to_thread(log.write, line)
            events = parser.feed(line)
            if events:
                await emit(events)
    finally:
        await asyncio.to_thread(log.close)


async def _supervise(reader: "asyncio.Task[None]", exited: "asyncio.Task[int]") -> None:
    done, _ = await asyncio.wait({reader, exited}, return_when=asyncio.FIRST_COMPLETED)
    if reader in done:
        reader.result()
        return
    await asyncio.wait({reader}, timeout=DRAIN_GRACE_SECONDS)
    if reader.done():
        reader.result()


async def _stop(proc: "asyncio.subprocess.Process") -> None:
    _signal_group(proc, signal.SIGTERM)
    if proc.returncode is None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(proc.wait(), KILL_WAIT_SECONDS)
    _signal_group(proc, signal.SIGKILL)
    if proc.returncode is None:
        await proc.wait()


def stderr_tail(path: Path) -> str:
    data = path.read_bytes()[-STDERR_TAIL_BYTES:]
    return data.decode("utf-8", errors="replace").strip()


async def run_pi(run: PiRun, parser: PiStream, emit: EmitEvents) -> None:
    await asyncio.to_thread(run.log_dir.mkdir, parents=True, exist_ok=True)
    stderr_path = run.log_dir / "stderr.log"
    errors = await asyncio.to_thread(stderr_path.open, "ab")
    try:
        proc = await asyncio.create_subprocess_exec(
            *run.argv,
            cwd=run.cwd,
            env=run.env,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=errors,
            start_new_session=True,
            limit=run.line_cap_bytes,
        )
        await _drive(proc, run, parser, emit)
    finally:
        await asyncio.to_thread(errors.close)
    if proc.returncode != 0:
        tail = await asyncio.to_thread(stderr_tail, stderr_path)
        raise NodeError(f"pi exited with code {proc.returncode}: {tail}")


async def _drive(
    proc: "asyncio.subprocess.Process", run: PiRun, parser: PiStream, emit: EmitEvents
) -> None:
    ACTIVE.add(proc)
    reader: asyncio.Task[None] | None = None
    exited: asyncio.Task[int] | None = None
    try:
        if proc.stdout is None:
            raise NodeError("pi has no output stream.")
        reader = asyncio.create_task(_read(proc.stdout, run, parser, emit))
        exited = asyncio.create_task(proc.wait())
        await _supervise(reader, exited)
        await asyncio.wait_for(proc.wait(), KILL_WAIT_SECONDS)
    except TimeoutError as error:
        raise NodeError("pi did not exit after its output ended.") from error
    finally:
        for task in (reader, exited):
            if task is not None:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        await _stop(proc)
        ACTIVE.discard(proc)
