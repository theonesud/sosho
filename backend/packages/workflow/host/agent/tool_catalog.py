import asyncio
import json
import os
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from pydantic import ValidationError

from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.host.agent.pi import TOOLS_FILE_ENV, base_env
from backend.packages.workflow.host.settings import HostSettings
from backend.packages.workflow.library.tools import TOOLS, TOOLS_ENTRY, ToolInfo

DUMP_SECONDS = 180.0
DUMP_ROLE = "local-uncensored"
DESCRIPTION_CHARS = 200


def dump_argv(settings: HostSettings) -> list[str]:
    argv = [settings.pi_path(), "--raw", "-p", "--no-session", "--mode", "json"]
    argv += ["--provider", "litellm", "--model", DUMP_ROLE]
    argv += ["--no-context-files", "--no-prompt-templates", "--no-skills"]
    for extension in settings.extension_paths():
        argv += ["-e", str(extension)]
    return [*argv, "--", "list tools"]


def read_dump(path: Path) -> list[ToolInfo]:
    try:
        tools = TOOLS.validate_python(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, ValidationError):
        return []
    return [ToolInfo(name=t.name, description=t.description[:DESCRIPTION_CHARS]) for t in tools]


async def list_pi_tools(settings: HostSettings) -> list[ToolInfo]:
    folder = settings.runs_dir.expanduser() / "workflow" / "_catalog"
    await asyncio.to_thread(folder.mkdir, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="workflow-tools-") as scratch:
        target = Path(scratch) / "tools.json"
        env = {**base_env(settings), TOOLS_FILE_ENV: str(target)}
        proc = await asyncio.create_subprocess_exec(
            *dump_argv(settings),
            cwd=folder,
            env=env,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
            start_new_session=True,
        )
        try:
            await asyncio.wait_for(proc.wait(), DUMP_SECONDS)
        except TimeoutError:
            os.killpg(proc.pid, 9)
            await proc.wait()
        return await asyncio.to_thread(read_dump, target)


async def publish_tools(settings: HostSettings) -> int:
    tools = await list_pi_tools(settings)
    if tools:
        text = TOOLS.dump_json(tools).decode()
        await asyncio.to_thread(
            engine_context.current().store.save_catalog, TOOLS_ENTRY, text, datetime.now(UTC)
        )
    return len(tools)
