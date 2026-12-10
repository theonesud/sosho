import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

ASGI = re.compile(r"^[\w.]+:\w+$")


@dataclass(frozen=True)
class Entry:
    kind: str
    target: str


def as_items(value: object) -> list[str]:
    if isinstance(value, list):
        return [str(item) for item in cast("list[Any]", value)]
    text = str(value).strip()
    if text.startswith("["):
        try:
            loaded: object = json.loads(text)
        except json.JSONDecodeError:
            return [text]
        if isinstance(loaded, list):
            return [str(item) for item in cast("list[Any]", loaded)]
    return [text]


def command_tokens(value: object) -> tuple[str, ...]:
    return tuple(part for item in as_items(value) for part in item.split())


def is_python(word: str) -> bool:
    return word.rsplit("/", 1)[-1].startswith("python")


def entries(tokens: tuple[str, ...]) -> list[Entry]:
    found: list[Entry] = []
    for index, word in enumerate(tokens):
        rest = tokens[index + 1 :]
        if word == "-m" and index and is_python(tokens[index - 1]) and rest:
            found.append(Entry("module", rest[0]))
        elif word.rsplit("/", 1)[-1] == "uvicorn":
            app = next((t for t in rest if ASGI.match(t)), None)
            if app:
                found.append(Entry("asgi", app))
        elif is_python(word):
            script = next((t for t in rest if not t.startswith("-")), None)
            if script and script.endswith(".py"):
                found.append(Entry("script", script))
    return found


def resolve_module(root: Path, bases: tuple[str, ...], dotted: str) -> str | None:
    stem = dotted.replace(".", "/")
    for base in bases:
        prefix = f"{base}/{stem}" if base else stem
        for candidate in (f"{prefix}.py", f"{prefix}/__init__.py", f"{prefix}/__main__.py"):
            if (root / candidate).is_file():
                return candidate
    return None
