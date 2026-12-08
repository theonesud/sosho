import hashlib
import re
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import cast

PATH_KEYS = ("file_path", "filePath", "path", "TargetFile", "target_file", "AbsolutePath")
INPUT_KEYS = ("tool_input", "toolInput", "input", "args", "arguments")
SOURCE = "sosho-guard"

Payload = Mapping[str, object]


def empty() -> dict[str, object]:
    return {"injectSteps": [], "terminationBehavior": ""}


def as_map(value: object) -> Payload:
    return cast(Payload, value) if isinstance(value, dict) else {}


def clean(text: str, default: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", text) or default


def state_dir(payload: Payload) -> Path:
    cid = payload.get("conversationId")
    name = clean(cid, "default") if isinstance(cid, str) and cid else "default"
    return Path(tempfile.gettempdir()) / "sosho-antigravity" / name


def edited_path(payload: Payload) -> str:
    args = as_map(as_map(payload.get("toolCall")).get("args"))
    if not args:
        for key in INPUT_KEYS:
            if isinstance(payload.get(key), dict):
                args = as_map(payload[key])
                break
    for key in PATH_KEYS:
        value = args.get(key)
        if isinstance(value, str) and value:
            return value
    return ""


def record_post(payload: Payload, code: int, stderr: str) -> None:
    path = edited_path(payload)
    if not path:
        return
    directory = state_dir(payload)
    directory.mkdir(parents=True, exist_ok=True)
    key = clean(path, "file")
    fail, note = directory / f"{key}.fail", directory / f"{key}.note"
    text = stderr.strip()
    if code == 2:
        fail.write_text(text)
        return
    fail.unlink(missing_ok=True)
    reminders = "\n".join(x for x in text.splitlines() if x.startswith("Reminder:"))
    if reminders:
        note.write_text(reminders)
    else:
        note.unlink(missing_ok=True)


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def message(text: str, behavior: str) -> dict[str, object]:
    step = {"systemMessage": {"systemMessage": text, "metadata": {"source": SOURCE}}}
    return {"injectSteps": [step], "terminationBehavior": behavior}


def turn(payload: Payload) -> dict[str, object]:
    directory = state_dir(payload)
    last_fail, last_note = directory / "last-fail", directory / "last-note"
    fails = sorted(directory.glob("*.fail"))
    if fails:
        body = "\n".join(f.read_text() for f in fails)
        text = "A check failed after your edit. Fix it before you continue:\n" + body
        if last_fail.exists() and last_fail.read_text() == digest(text):
            return empty()
        last_fail.write_text(digest(text))
        return message(text, "force_continue")
    last_fail.unlink(missing_ok=True)
    lines: list[str] = []
    for f in sorted(directory.glob("*.note")):
        for line in f.read_text().splitlines():
            if line and line not in lines:
                lines.append(line)
        f.unlink()
    if not lines:
        return empty()
    text = "\n".join(lines)
    if last_note.exists() and last_note.read_text() == digest(text):
        return empty()
    last_note.write_text(digest(text))
    return message(text, "")
