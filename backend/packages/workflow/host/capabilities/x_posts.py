import asyncio
import os
import shutil
import tempfile
from pathlib import Path

from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.host.capabilities.base import HostRunner, host_for
from backend.packages.workflow.library.capability_specs import XSettings, XSource

SCRIPT = ("social-x", "scripts", "x-harvest.sh")
LOGIN_MESSAGE = "X needs your logged-in Chrome session"
LOGIN_WALL = ("Sign in to X", "Log in to X", "Create your account")
HARVEST_TIMEOUT = 180.0
HEADER_MARKS = ("# X.com Harvest:", "Harvested from host Chrome")
ERROR_CHARS = 200


def x_target(source: XSource, query: str) -> str:
    if source == "bookmarks":
        return "bookmarks"
    cleaned = query.strip()
    if not cleaned:
        raise NodeError("Input query: the query is empty.")
    if source == "user":
        handle = cleaned.removeprefix("@")
        if not (handle.replace("_", "").isalnum() and len(handle) <= 15):
            raise NodeError(f"Input query: {query!r} is not an X user name.")
        return f"https://x.com/{handle}"
    return cleaned


def read_harvest(text: str) -> str:
    lines = [ln for ln in text.splitlines() if not ln.startswith(HEADER_MARKS)]
    body = "\n".join(lines).strip()
    if not body or any(mark in body for mark in LOGIN_WALL):
        raise NodeError(f"{LOGIN_MESSAGE}. X showed no posts.")
    return body


async def harvest(
    script: Path, target: str, screens: int, folder: Path, dokobot: str | None = None
) -> str:
    found = dokobot if dokobot is not None else shutil.which("dokobot")
    if found is None:
        raise NodeError(f"{LOGIN_MESSAGE}. The dokobot command is not on the PATH.")
    out = folder / "harvest.md"
    env = {"SOSHO_PERMANENT_DIR": str(folder), "SOSHO_SCRATCH_DIR": str(folder)}
    process = await asyncio.create_subprocess_exec(
        "bash",
        str(script),
        target,
        "--screens",
        str(screens),
        "--out",
        str(out),
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
        env={**os.environ, **env},
    )
    try:
        _, err = await asyncio.wait_for(process.communicate(), HARVEST_TIMEOUT)
    except TimeoutError as error:
        process.kill()
        raise NodeError(f"{LOGIN_MESSAGE}. The read of X did not finish in time.") from error
    if process.returncode != 0 or not out.is_file():
        detail = err.decode("utf-8", errors="replace").strip()[:ERROR_CHARS]
        raise NodeError(f"{LOGIN_MESSAGE}. The harvest failed: {detail}")
    return out.read_text(encoding="utf-8", errors="replace")


class XPostsFetch(HostRunner[XSettings]):
    settings_model = XSettings

    async def call(self, settings: XSettings, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        host = host_for("x_posts_fetch")
        target = x_target(settings.source, str(inputs.get("query", "")))
        script = host.settings.skills_dir.joinpath(*SCRIPT)
        if not script.is_file():
            raise NodeError(f"The social-x script {script} is missing.")
        with tempfile.TemporaryDirectory(prefix="workflow-x-") as folder:
            text = await harvest(script, target, settings.screens, Path(folder))
        return {"posts": read_harvest(text)}
