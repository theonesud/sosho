import asyncio
import contextlib
import json
import os
import uuid
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, JsonValue, ValidationError

from backend.packages.workflow.domain.errors import NodeError

CODE_TIMEOUT_SECONDS = 1800.0
CODE_MEMORY = "4g"
CODE_CPUS = "4"
CODE_PIDS = "256"
CODE_WORKDIR = "/work"
CODE_TMPFS = "/tmp:rw,noexec,nosuid,size=64m"  # noqa: S108
MAX_ERROR_CHARS = 1000


class CodeReply(BaseModel):
    ok: bool
    result: JsonValue = None
    error: str = ""


@dataclass(frozen=True)
class Sandbox:
    image: str
    folder: Path
    seconds: float = CODE_TIMEOUT_SECONDS
    name: str | None = None


def code_user() -> str:
    return f"{os.getuid()}:{os.getgid()}"


def docker_argv(image: str, name: str, folder: Path) -> list[str]:
    return [
        "docker",
        "run",
        "--rm",
        "--interactive",
        "--name",
        name,
        "--pull",
        "never",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        CODE_TMPFS,
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--user",
        code_user(),
        "--volume",
        f"{folder}:{CODE_WORKDIR}:rw",
        "--workdir",
        CODE_WORKDIR,
        "--env",
        "HOME=/tmp",
        "--pids-limit",
        CODE_PIDS,
        "--memory",
        CODE_MEMORY,
        "--memory-swap",
        CODE_MEMORY,
        "--cpus",
        CODE_CPUS,
        image,
    ]


def _last_line(raw: bytes) -> str:
    lines = raw.decode(errors="replace").strip().splitlines()
    return lines[-1][:MAX_ERROR_CHARS] if lines else ""


async def _kill(name: str) -> None:
    killer = await asyncio.create_subprocess_exec(
        "docker",
        "rm",
        "--force",
        name,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    await killer.wait()


def _reply(out: bytes, err: bytes, code: int | None) -> JsonValue:
    try:
        reply = CodeReply.model_validate_json(out)
    except ValidationError as error:
        detail = _last_line(err)
        raise NodeError(
            f"The code container stopped with exit code {code}. {detail}".strip()
        ) from error
    if not reply.ok:
        raise NodeError(reply.error)
    return reply.result


def _stop(proc: asyncio.subprocess.Process) -> None:
    with contextlib.suppress(ProcessLookupError):
        proc.kill()


async def run_in_container(
    box: Sandbox, source: str, function: str, inputs: dict[str, JsonValue]
) -> JsonValue:
    name = box.name or f"workflow-code-{uuid.uuid4().hex}"
    request = json.dumps({"code": source, "function": function, "inputs": inputs}).encode()
    try:
        proc = await asyncio.create_subprocess_exec(
            *docker_argv(box.image, name, box.folder),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as error:
        raise NodeError("Docker is not available on the worker host.") from error
    try:
        out, err = await asyncio.wait_for(proc.communicate(request), box.seconds)
    except TimeoutError as error:
        await _kill(name)
        _stop(proc)
        await proc.wait()
        raise NodeError(f"The code ran longer than {box.seconds:g} seconds.") from error
    except asyncio.CancelledError:
        await _kill(name)
        _stop(proc)
        raise
    return _reply(out, err, proc.returncode)
