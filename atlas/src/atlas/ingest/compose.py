import posixpath
import re
from dataclasses import dataclass
from typing import Any, cast

import yaml

from atlas.ingest.entry import command_tokens
from atlas.ingest.infra import as_dict, find_line

DEFAULT = re.compile(r"\$\{[^}:-]*:?-(\d+)\}")
INTERPOLATION = re.compile(r"\$\{[^}]*\}")
PORT_FLAG = re.compile(r"^--port=(\d+)$")
MAX_RANGE = 64


@dataclass(frozen=True)
class Service:
    file: str
    name: str
    line: int
    context: str | None
    dockerfile: str | None
    command: tuple[str, ...]
    command_line: int
    ports: frozenset[int]
    depends: tuple[tuple[str, int], ...]
    env: tuple[tuple[str, str, int], ...]
    health: str | None
    health_line: int


def as_list(value: object) -> list[Any]:
    return cast("list[Any]", value) if isinstance(value, list) else []


def port_numbers(spec: object) -> set[int]:
    found = as_dict(spec)
    if found:
        return {n for key in ("published", "target") for n in port_numbers(found.get(key))}
    text = INTERPOLATION.sub("", DEFAULT.sub(r"\1", str(spec))).split("/", 1)[0]
    ports: set[int] = set()
    for part in text.split(":"):
        low, _, high = part.partition("-")
        if low.isdigit() and (not high or high.isdigit()):
            ports.update(range(int(low), min(int(high or low), int(low) + MAX_RANGE) + 1))
    return ports


def flag_ports(tokens: tuple[str, ...]) -> set[int]:
    found: set[int] = set()
    for index, word in enumerate(tokens):
        match = PORT_FLAG.match(word)
        if match:
            found.add(int(match.group(1)))
        elif word == "--port" and index + 1 < len(tokens) and tokens[index + 1].isdigit():
            found.add(int(tokens[index + 1]))
    return found


def build_of(rel: str, spec: dict[str, Any]) -> tuple[str | None, str | None]:
    build = spec.get("build")
    if build is None:
        return None, None
    details = as_dict(build)
    context = str(details.get("context", ".")) if details else str(build)
    folder = posixpath.normpath(posixpath.join(posixpath.dirname(rel), context))
    name = str(details.get("dockerfile", "Dockerfile"))
    return folder, posixpath.normpath(posixpath.join(folder, name))


def env_pairs(
    spec: dict[str, Any], lines: list[str], start: int
) -> tuple[tuple[str, str, int], ...]:
    environment: object = spec.get("environment") or {}
    mapping = as_dict(environment)
    if mapping:
        pairs = [(str(k), str(v)) for k, v in mapping.items()]
    else:
        pairs = [str(i).partition("=")[::2] for i in as_list(environment)]
    return tuple((k, v, find_line(lines, re.escape(k), start)) for k, v in pairs)


def parse(rel: str, source: str) -> list[Service]:
    lines = source.splitlines()
    found: list[Service] = []
    for name, raw in as_dict(as_dict(yaml.safe_load(source)).get("services")).items():
        spec = as_dict(raw)
        start = find_line(lines, rf"^\s+{re.escape(str(name))}:") - 1
        context, dockerfile = build_of(rel, spec)
        command = command_tokens(spec.get("command") or "")
        depends: object = spec.get("depends_on") or []
        names = list(as_dict(depends)) or as_list(depends)
        names += [str(link).split(":", 1)[0] for link in as_list(spec.get("links"))]
        ports = {
            n
            for p in as_list(spec.get("ports")) + as_list(spec.get("expose"))
            for n in port_numbers(p)
        }
        check = as_dict(spec.get("healthcheck"))
        test: object = check.get("test", "")
        health = " ".join(map(str, as_list(test))) or str(test)
        found.append(
            Service(
                file=rel,
                name=str(name),
                line=start + 1,
                context=context,
                dockerfile=dockerfile,
                command=command,
                command_line=find_line(lines, r"command:", start),
                ports=frozenset(ports | flag_ports(command)),
                depends=tuple(
                    (str(d), find_line(lines, rf"\b{re.escape(str(d))}\b", start)) for d in names
                ),
                env=env_pairs(spec, lines, start),
                health=health if check else None,
                health_line=find_line(lines, r"healthcheck:", start),
            )
        )
    return found
