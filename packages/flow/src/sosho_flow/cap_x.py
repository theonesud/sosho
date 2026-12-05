import asyncio
import os
import shutil
import tempfile
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from sosho_flow.errors import NodeError
from sosho_flow.function_item import HostItem, host_for, port
from sosho_flow.settings import Port
from sosho_flow.value_types import TextType

SCRIPT = ("social-x", "scripts", "x-harvest.sh")
LOGIN_MESSAGE = "X needs your logged-in Chrome session"
LOGIN_WALL = ("Sign in to X", "Log in to X", "Create your account")
HARVEST_TIMEOUT = 180.0
HEADER_MARKS = ("# X.com Harvest:", "Harvested from host Chrome")
ERROR_CHARS = 200
XSource = Literal["user", "search", "bookmarks"]


class XSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: XSource = "search"
    screens: int = Field(default=4, ge=1, le=30)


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


class XPostsFetch(HostItem[XSettings]):
    settings_model = XSettings

    def ports(self, settings: XSettings) -> tuple[list[Port], list[Port]]:
        inputs = [] if settings.source == "bookmarks" else [port("query", TextType())]
        return inputs, [port("posts", TextType())]

    async def call(self, settings: XSettings, inputs: dict[str, JsonValue]) -> dict[str, JsonValue]:
        host = host_for("x_posts_fetch")
        target = x_target(settings.source, str(inputs.get("query", "")))
        script = host.settings.skills_dir.joinpath(*SCRIPT)
        if not script.is_file():
            raise NodeError(f"The social-x script {script} is missing.")
        with tempfile.TemporaryDirectory(prefix="flow-x-") as folder:
            text = await harvest(script, target, settings.screens, Path(folder))
        return {"posts": read_harvest(text)}
