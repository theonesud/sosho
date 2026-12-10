import asyncio
from pathlib import Path


async def execute(args: list[str], root: Path) -> str:
    proc = await asyncio.create_subprocess_exec(
        *args,
        cwd=root,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    out, _ = await proc.communicate()
    return out.decode()


def run(args: list[str], root: Path) -> str:
    return asyncio.run(execute(args, root))
