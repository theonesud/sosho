import asyncio
from pathlib import Path, PurePosixPath, PureWindowsPath

from pydantic import BaseModel, ConfigDict, JsonValue

from sosho_flow.errors import NodeError
from sosho_flow.function_item import HostItem, folder_for, port
from sosho_flow.settings import Port
from sosho_flow.value_types import TextType

MAX_READ_BYTES = 10_485_760


class NoSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")


def safe_path(folder: Path, relative: str) -> tuple[Path, str]:
    if not relative.strip():
        raise NodeError("Input path: the path is empty.")
    if "\x00" in relative:
        raise NodeError("Input path: the path has a null character.")
    if relative.startswith(("/", "\\", "~")) or PureWindowsPath(relative).anchor:
        raise NodeError(f"Input path: {relative!r} is not relative to the run folder.")
    parts = PurePosixPath(relative.replace("\\", "/")).parts
    if ".." in parts:
        raise NodeError(f"Input path: {relative!r} leaves the run folder.")
    base = folder.resolve()
    target = base.joinpath(*parts).resolve()
    if target == base or not target.is_relative_to(base):
        raise NodeError(f"Input path: {relative!r} is outside the run folder.")
    return target, target.relative_to(base).as_posix()


def _write(folder: Path, relative: str, content: str) -> str:
    target, shown = safe_path(folder, relative)
    if target.is_dir():
        raise NodeError(f"Input path: {shown} is a folder.")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    except OSError as error:
        raise NodeError(
            f"The file {shown} cannot be written: {error.strerror or error}."
        ) from error
    return shown


def _read(folder: Path, relative: str) -> str:
    target, shown = safe_path(folder, relative)
    if not target.is_file():
        raise NodeError(f"The file {shown} does not exist in the run folder.")
    try:
        if target.stat().st_size > MAX_READ_BYTES:
            raise NodeError(f"The file {shown} is larger than {MAX_READ_BYTES} bytes.")
        return target.read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        raise NodeError(f"The file {shown} is not UTF-8 text.") from error
    except OSError as error:
        raise NodeError(f"The file {shown} cannot be read: {error.strerror or error}.") from error


class WriteFile(HostItem[NoSettings]):
    settings_model = NoSettings

    def ports(self, settings: NoSettings) -> tuple[list[Port], list[Port]]:
        del settings
        inputs = [port("path", TextType()), port("content", TextType())]
        return inputs, [port("path", TextType())]

    async def call(
        self, settings: NoSettings, inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        del settings
        folder = folder_for("write_file")
        shown = await asyncio.to_thread(_write, folder, str(inputs["path"]), str(inputs["content"]))
        return {"path": shown}


class ReadFile(HostItem[NoSettings]):
    settings_model = NoSettings

    def ports(self, settings: NoSettings) -> tuple[list[Port], list[Port]]:
        del settings
        return [port("path", TextType())], [port("content", TextType())]

    async def call(
        self, settings: NoSettings, inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        del settings
        folder = folder_for("read_file")
        return {"content": await asyncio.to_thread(_read, folder, str(inputs["path"]))}
