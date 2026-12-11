import asyncio
import os
from pathlib import Path
from typing import NamedTuple


class RunResult(NamedTuple):
    stdout: str
    stderr: str
    returncode: int


async def execute(args: list[str], root: Path, env: dict[str, str] | None = None) -> RunResult:
    merged = {**os.environ, **env} if env is not None else None
    proc = await asyncio.create_subprocess_exec(
        *args,
        cwd=root,
        env=merged,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out, err = await proc.communicate()
    return RunResult(
        out.decode(errors="replace"),
        err.decode(errors="replace"),
        proc.returncode or 0,
    )


def run_result(args: list[str], root: Path, env: dict[str, str] | None = None) -> RunResult:
    return asyncio.run(execute(args, root, env))


def run(args: list[str], root: Path, env: dict[str, str] | None = None) -> str:
    return run_result(args, root, env).stdout
