import asyncio
import json
import uuid

from pydantic import BaseModel, JsonValue, ValidationError

from sosho_flow.errors import NodeError

CODE_TIMEOUT_SECONDS = 60.0
CODE_MEMORY = "512m"
CODE_CPUS = "1"
CODE_PIDS = "64"
CODE_TMPFS = "/tmp:rw,noexec,nosuid,size=64m"  # noqa: S108
CODE_USER = "10002:10002"
MAX_ERROR_CHARS = 1000


class CodeReply(BaseModel):
    ok: bool
    result: JsonValue = None
    error: str = ""


def docker_argv(image: str, name: str) -> list[str]:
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
        CODE_USER,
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
        "kill",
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


async def run_in_container(
    image: str, source: str, function: str, inputs: dict[str, JsonValue]
) -> JsonValue:
    name = f"flow-code-{uuid.uuid4().hex}"
    request = json.dumps({"code": source, "function": function, "inputs": inputs}).encode()
    try:
        proc = await asyncio.create_subprocess_exec(
            *docker_argv(image, name),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as error:
        raise NodeError("Docker is not available on the worker host.") from error
    try:
        out, err = await asyncio.wait_for(proc.communicate(request), CODE_TIMEOUT_SECONDS)
    except TimeoutError as error:
        await _kill(name)
        proc.kill()
        await proc.wait()
        raise NodeError(f"The code ran longer than {int(CODE_TIMEOUT_SECONDS)} seconds.") from error
    except asyncio.CancelledError:
        await _kill(name)
        proc.kill()
        raise
    return _reply(out, err, proc.returncode)
