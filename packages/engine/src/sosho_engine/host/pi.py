import asyncio
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import signal
import threading
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO

from dbos import DBOS
from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from sosho_engine import runtime
from sosho_engine.errors import NodeFailedError, PolicyError, RunLimitError
from sosho_engine.execution.durable import outside_workflow
from sosho_engine.execution.model import RunStatus, Succeeded, engine_status
from sosho_engine.execution.scheduler import NodeJob
from sosho_engine.settings import Settings
from sosho_engine.spec.catalog import JsonDict, link_skills
from sosho_engine.spec.kinds import AgentNode, HostNode, LlmNode, SkillNode
from sosho_engine.spec.templating import render_template

MAX_TOOL_CALLS = 200
logger = logging.getLogger(__name__)
TRACKED = frozenset({"message_end", "turn_end", "tool_execution_end", "agent_end"})
FATAL_WHEN_MALFORMED = frozenset({"message_end", "agent_end"})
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


class Wire(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class WireCost(Wire):
    total: float = 0.0


class WireUsage(Wire):
    input: int = 0
    output: int = 0
    cache_read: int = Field(default=0, alias="cacheRead")
    reasoning: int = 0
    total_tokens: int = Field(default=0, alias="totalTokens")
    cost: WireCost = WireCost()


class WireContent(Wire):
    type: str
    text: str | None = None


class WireMessage(Wire):
    role: str
    content: list[WireContent] | str | None = None
    usage: WireUsage | None = None
    stop_reason: str | None = Field(default=None, alias="stopReason")
    error_message: str | None = Field(default=None, alias="errorMessage")


class WireEvent(Wire):
    type: str
    message: WireMessage | None = None
    messages: list[WireMessage] = []
    tool_name: str | None = Field(default=None, alias="toolName")
    is_error: bool = Field(default=False, alias="isError")


def _no_calls() -> list[dict[str, JsonValue]]:
    return []


@dataclass
class PiTrace:
    turns: int = 0
    tokens: dict[str, int] = field(
        default_factory=lambda: {
            "input": 0,
            "output": 0,
            "cache_read": 0,
            "reasoning": 0,
            "total_tokens": 0,
        }
    )
    cost: float = 0.0
    tool_calls: list[dict[str, JsonValue]] = field(default_factory=_no_calls)
    text: str | None = None
    stop_reason: str | None = None
    error_message: str | None = None
    ended: bool = False
    dropped: int = 0

    def feed(self, line: bytes) -> str | None:
        event = self._parse(line)
        if event is None:
            return None
        if event.type == "message_end":
            self._add_usage(event.message)
        elif event.type == "turn_end":
            self.turns += 1
        elif event.type == "tool_execution_end":
            self._add_tool(event)
        elif event.type == "agent_end":
            self._finish(event.messages)
        return event.type

    def _parse(self, line: bytes) -> WireEvent | None:
        try:
            return _parse(line)
        except ValidationError:
            self.dropped += 1
            return None

    def _add_usage(self, message: WireMessage | None) -> None:
        if message is None or message.role != "assistant" or message.usage is None:
            return
        usage = message.usage
        self.tokens["input"] += usage.input
        self.tokens["output"] += usage.output
        self.tokens["cache_read"] += usage.cache_read
        self.tokens["reasoning"] += usage.reasoning
        self.tokens["total_tokens"] += usage.total_tokens
        self.cost += usage.cost.total

    def _add_tool(self, event: WireEvent) -> None:
        if len(self.tool_calls) < MAX_TOOL_CALLS:
            self.tool_calls.append({"name": event.tool_name or "", "ok": not event.is_error})

    def _finish(self, messages: list[WireMessage]) -> None:
        self.ended = True
        last = next((m for m in reversed(messages) if m.role == "assistant"), None)
        if last is None:
            return
        self.stop_reason = last.stop_reason
        self.error_message = last.error_message
        content = last.content
        if isinstance(content, str):
            self.text = content
        elif content is not None:
            self.text = "".join(item.text or "" for item in content if item.type == "text")


def _parse(line: bytes) -> WireEvent | None:
    try:
        raw: JsonValue = json.loads(line)
    except ValueError:
        return None
    kind = raw.get("type") if isinstance(raw, dict) else None
    if not isinstance(kind, str):
        return None
    if kind not in TRACKED:
        return WireEvent(type=kind)
    try:
        return WireEvent.model_validate(raw)
    except ValidationError as error:
        if kind in FATAL_WHEN_MALFORMED:
            raise PiOutputError(f"pi sent a malformed {kind} event") from error
        raise


EVENT_LOG = "events.jsonl"
STDERR_LOG = "stderr.log"
STDERR_TAIL_BYTES = 2000
KILL_WAIT_SECONDS = 5.0
DRAIN_GRACE_SECONDS = 1.0
ACTIVE: set["asyncio.subprocess.Process"] = set()


class PiTimeoutError(NodeFailedError):
    pass


class PiCancelledError(NodeFailedError):
    pass


class PiOutputError(NodeFailedError):
    pass


class PiTurnLimitError(NodeFailedError):
    pass


@dataclass(frozen=True)
class PiRun:
    argv: list[str]
    env: dict[str, str]
    cwd: Path
    timeout_seconds: float
    max_turns: int
    stdout_cap_bytes: int
    line_cap_bytes: int
    poll_seconds: float
    cancelled: Callable[[], Awaitable[bool]]


def _signal_group(proc: "asyncio.subprocess.Process", number: int) -> None:
    try:
        os.killpg(proc.pid, number)
    except ProcessLookupError:
        return


async def terminate(proc: "asyncio.subprocess.Process") -> None:
    _signal_group(proc, signal.SIGTERM)
    if proc.returncode is None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(proc.wait(), KILL_WAIT_SECONDS)
    _signal_group(proc, signal.SIGKILL)
    if proc.returncode is None:
        await proc.wait()


def terminate_all() -> None:
    for proc in list(ACTIVE):
        if proc.returncode is None:
            _signal_group(proc, signal.SIGKILL)


async def _read(stream: asyncio.StreamReader, run: PiRun, trace: PiTrace) -> None:
    total = 0
    events = await asyncio.to_thread((run.cwd / EVENT_LOG).open, "wb")
    try:
        while True:
            try:
                line = await stream.readline()
            except ValueError as error:
                raise PiOutputError("a pi output line is above the size cap") from error
            if not line:
                return
            total += len(line)
            if total > run.stdout_cap_bytes:
                raise PiOutputError(f"pi output is above {run.stdout_cap_bytes} bytes")
            await asyncio.to_thread(events.write, line)
            if trace.feed(line) == "turn_start" and trace.turns >= run.max_turns:
                raise PiTurnLimitError(f"pi needs more than {run.max_turns} turns")
    finally:
        await asyncio.to_thread(events.close)


async def _supervise(
    reader: "asyncio.Task[None]",
    exited: "asyncio.Task[int]",
    proc: "asyncio.subprocess.Process",
    run: PiRun,
) -> None:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + run.timeout_seconds
    while True:
        done, _ = await asyncio.wait({reader, exited}, timeout=run.poll_seconds)
        if reader in done:
            reader.result()
            return
        if exited in done:
            _signal_group(proc, signal.SIGKILL)
            await asyncio.wait({reader}, timeout=DRAIN_GRACE_SECONDS)
            if reader.done():
                reader.result()
            return
        if loop.time() >= deadline:
            raise PiTimeoutError(f"pi ran longer than {run.timeout_seconds} seconds")
        if await run.cancelled():
            raise PiCancelledError("the run was cancelled")


async def _await_exit(proc: "asyncio.subprocess.Process") -> None:
    try:
        await asyncio.wait_for(proc.wait(), KILL_WAIT_SECONDS)
    except TimeoutError as error:
        raise PiTimeoutError("pi did not exit after its output ended") from error


def stderr_tail(path: Path) -> str:
    data = path.read_bytes()[-STDERR_TAIL_BYTES:]
    return data.decode("utf-8", errors="replace").strip()


async def _spawn(run: PiRun, errors: IO[bytes]) -> "asyncio.subprocess.Process":
    return await asyncio.create_subprocess_exec(
        *run.argv,
        cwd=run.cwd,
        env=run.env,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=errors,
        start_new_session=True,
        limit=run.line_cap_bytes,
    )


async def _drive(proc: "asyncio.subprocess.Process", run: PiRun, trace: PiTrace) -> None:
    ACTIVE.add(proc)
    reader: asyncio.Task[None] | None = None
    exited: asyncio.Task[int] | None = None
    try:
        if proc.stdout is None:
            raise NodeFailedError("pi has no output stream")
        reader = asyncio.create_task(_read(proc.stdout, run, trace))
        exited = asyncio.create_task(proc.wait())
        await _supervise(reader, exited, proc, run)
        await _await_exit(proc)
    finally:
        for task in (reader, exited):
            if task is not None:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        await terminate(proc)
        ACTIVE.discard(proc)


async def run_pi(run: PiRun) -> PiTrace:
    trace = PiTrace()
    stderr_path = run.cwd / STDERR_LOG
    errors = await asyncio.to_thread(stderr_path.open, "wb")
    try:
        proc = await _spawn(run, errors)
        await _drive(proc, run, trace)
    finally:
        await asyncio.to_thread(errors.close)
    if trace.dropped:
        logger.warning("pi dropped %d malformed events", trace.dropped)
    if proc.returncode != 0:
        tail = await asyncio.to_thread(stderr_tail, stderr_path)
        raise NodeFailedError(f"pi exited with code {proc.returncode}: {tail}")
    return trace


MAX_TEXT_CHARS = 20_000
INSTRUCTIONS_HEADING = "Instructions:"
TASK_HEADING = "Task:"
GPU_GATE = threading.Semaphore(1)
GATE_POLL_SECONDS = 0.2


def trace_env(run_id: str, node_id: str) -> dict[str, str]:
    return {
        "SOSHO_TRACE_PARENT_TRACE_ID": hashlib.sha256(run_id.encode()).hexdigest()[:32],
        "SOSHO_TRACE_PARENT_SPAN_ID": hashlib.sha256(f"{run_id}:{node_id}".encode()).hexdigest()[
            :16
        ],
        "SOSHO_TRACE_PARENT_SESSION_ID": run_id,
    }


def check_skills_allowed(names: list[str], allowed: list[str] | None) -> None:
    for name in names:
        if allowed is not None and name not in allowed:
            raise PolicyError(f"policy denies skill {name}")


def node_skills(node: HostNode) -> list[str]:
    if isinstance(node, LlmNode):
        return []
    return [node.skill] if isinstance(node, SkillNode) else list(node.skills)


def node_turns(node: HostNode) -> int:
    return 1 if isinstance(node, LlmNode) else node.max_turns


def safe_prompt(prompt: str) -> str:
    return f" {prompt}" if prompt.startswith(("-", "@")) else prompt


def compose_prompt(instructions: str | None, task: str) -> str:
    if not instructions:
        return safe_prompt(task)
    return f"{INSTRUCTIONS_HEADING}\n{instructions}\n\n{TASK_HEADING}\n{task}"


def build_argv(settings: Settings, node: HostNode, job: NodeJob) -> list[str]:
    argv = [settings.pi_path(), "--raw", "-p", "--no-session", "--mode", "json"]
    argv += ["--provider", "litellm", "--model", node.role]
    if node.thinking is not None:
        argv += ["--thinking", node.thinking]
    for extension in settings.pi_extension_paths():
        argv += ["-e", str(extension)]
    if isinstance(node, LlmNode):
        argv += ["--no-tools", "--no-skills", "--no-context-files"]
        system = render_template(node.system, job.data) if node.system else None
        return [*argv, compose_prompt(system, render_template(node.prompt, job.data))]
    if isinstance(node, SkillNode):
        note = f"Use the skill {node.skill} for this task."
        return [*argv, compose_prompt(note, render_template(node.task, job.data))]
    instructions = render_template(node.instructions, job.data) if node.instructions else None
    return [*argv, compose_prompt(instructions, render_template(node.prompt, job.data))]


def build_env(settings: Settings, job: NodeJob) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if name in ENV_ALLOWLIST or name.startswith(ENV_PREFIXES)
    }
    env["PI_SKIP_WARMUP"] = "1"
    env["SOSHO_ROOT"] = str(settings.repo_root)
    env["SOSHO_PI_STATE"] = "root"
    env.update(trace_env(job.run_id, job.node.id))
    return env


def llm_output(text: str, node: LlmNode) -> JsonDict:
    output: JsonDict = {"text": text, "role": node.role}
    if node.json_output:
        output["data"] = parse_json_text(text)
    return output


def build_output(trace: PiTrace, node: HostNode, started: float, workdir: str) -> JsonDict:
    text = trace.text or ""
    if isinstance(node, LlmNode):
        return llm_output(text, node)
    usage: dict[str, JsonValue] = {"turns": trace.turns, "cost": trace.cost}
    usage.update(trace.tokens)
    output: JsonDict = {
        "text": text[:MAX_TEXT_CHARS],
        "truncated": len(text) > MAX_TEXT_CHARS,
        "role": node.role,
        "usage": usage,
        "tool_calls": list(trace.tool_calls),
        "duration_ms": int((time.monotonic() - started) * 1000),
        "workdir": workdir,
    }
    if isinstance(node, SkillNode):
        output["skill"] = node.skill
    else:
        output["skills"] = list(node.skills)
    return output


def check_trace(trace: PiTrace) -> None:
    if not trace.ended:
        raise NodeFailedError("pi ended without an agent_end event")
    if trace.stop_reason == "error":
        raise NodeFailedError(f"pi model error: {trace.error_message or 'unknown'}")


async def _cancelled() -> bool:
    workflow_id = DBOS.workflow_id
    if workflow_id is None:
        return False
    status = await outside_workflow(DBOS.get_workflow_status_async(workflow_id))
    return status is not None and engine_status(status.status) is RunStatus.CANCELLED


async def _hold_gpu(poll_seconds: float) -> None:
    while not GPU_GATE.acquire(blocking=False):
        if await _cancelled():
            raise NodeFailedError("the run was cancelled")
        await asyncio.sleep(max(poll_seconds, GATE_POLL_SECONDS))


def turn_limit(node: HostNode, job: NodeJob, attempt: int) -> int:
    limit = min(node_turns(node), job.llm_left - (attempt - 1) * node_turns(node))
    if limit < 1:
        raise RunLimitError("the LLM call budget is used")
    return limit


async def _run(settings: Settings, node: HostNode, job: NodeJob, limit: int) -> Succeeded:
    attempt = attempt_number()
    started = time.monotonic()
    path = workdir_for(settings.runs_dir, job.run_id, node.id, _iteration(job), attempt)
    await prepare_in_thread(path, settings.skills_path(), node_skills(node))
    request = PiRun(
        argv=build_argv(settings, node, job),
        env=build_env(settings, job),
        cwd=path,
        timeout_seconds=node.timeout_seconds or settings.pi_default_timeout_seconds,
        max_turns=limit,
        stdout_cap_bytes=settings.pi_stdout_cap_bytes,
        line_cap_bytes=settings.pi_line_cap_bytes,
        poll_seconds=settings.worker_poll_seconds,
        cancelled=_cancelled,
    )
    trace = await run_pi(request)
    check_trace(trace)
    calls = attempt if isinstance(node, LlmNode) else (attempt - 1) * node.max_turns + trace.turns
    return Succeeded(output=build_output(trace, node, started, str(path)), llm_calls=calls)


async def execute_host(job: NodeJob) -> Succeeded:
    node = job.node
    if not isinstance(node, (AgentNode, SkillNode, LlmNode)):
        raise NodeFailedError(f"node {node.id} is not a host node")
    check_skills_allowed(node_skills(node), job.allowed_skills)
    settings = runtime.current().settings
    limit = turn_limit(node, job, attempt_number())
    gated = node.role in settings.gpu_roles
    if gated:
        await _hold_gpu(settings.worker_poll_seconds)
    try:
        return await _run(settings, node, job, limit)
    finally:
        if gated:
            GPU_GATE.release()


UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


def _safe(name: str) -> str:
    cleaned = UNSAFE.sub("_", name).lstrip(".")
    return cleaned or "_"


def workdir_for(runs_dir: Path, run_id: str, node_id: str, iteration: int, attempt: int) -> Path:
    root = runs_dir.expanduser().resolve()
    path = root / _safe(run_id) / _safe(node_id) / f"{iteration}-{attempt}"
    if not path.is_relative_to(root):
        raise NodeFailedError(f"workdir {path} is outside {root}")
    return path


def _iteration(job: NodeJob) -> int:
    loop = job.data.get("loop")
    count = loop.get("iteration") if isinstance(loop, dict) else None
    return count if isinstance(count, int) else 0


def prepare_workdir(path: Path, skills_dir: Path, skills: list[str]) -> Path:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True)
    link_skills(path, skills_dir, skills)
    return path


async def prepare_in_thread(path: Path, skills_dir: Path, skills: list[str]) -> Path:
    return await asyncio.to_thread(prepare_workdir, path, skills_dir, skills)


def remove_run_workdirs(runs_dir: Path, run_ids: list[str]) -> None:
    root = runs_dir.expanduser().resolve()
    for run_id in run_ids:
        path = root / _safe(run_id)
        if path.is_relative_to(root) and path != root:
            shutil.rmtree(path, ignore_errors=True)


FENCE = re.compile(r"^```[a-zA-Z]*\s*(.*?)\s*```$", re.DOTALL)


def parse_json_text(text: str) -> JsonValue:
    stripped = text.strip()
    fenced = FENCE.match(stripped)
    try:
        return json.loads(fenced.group(1) if fenced else stripped)
    except json.JSONDecodeError as error:
        raise NodeFailedError(f"model output is not JSON: {error}") from error


def attempt_number() -> int:
    status = DBOS.step_status
    return (status.current_attempt or 0) + 1 if status is not None else 1
