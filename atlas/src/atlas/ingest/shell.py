import asyncio
from pathlib import Path
from typing import NamedTuple


class RunResult(NamedTuple):
    stdout: str
    stderr: str
    returncode: int


async def execute(args: list[str], root: Path) -> RunResult:
    proc = await asyncio.create_subprocess_exec(
        *args,
        cwd=root,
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


def run_result(args: list[str], root: Path) -> RunResult:
    return asyncio.run(execute(args, root))


def run(args: list[str], root: Path) -> str:
    return run_result(args, root).stdout
