import re
from pathlib import Path
from typing import Any, cast

import duckdb
import yaml

from atlas.config import Config
from atlas.ingest.files import insert_many, walk_files

COMPOSE_NAMES = ("compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml")
ENV_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")
COMPOSE_REF = re.compile(r"(?<!\$)\$(?:\{([A-Za-z_]\w*)|([A-Za-z_]\w*))")
Env = tuple[str, str, str, int]
Wiring = tuple[str, str | None, str, str, str, int]


def logical_lines(text: str) -> list[tuple[int, str]]:
    found: list[tuple[int, str]] = []
    start, buffer = 0, ""
    for number, line in enumerate(text.splitlines(), start=1):
        if not buffer:
            start = number
        if line.rstrip().endswith("\\"):
            buffer += line.rstrip()[:-1] + " "
            continue
        found.append((start, (buffer + line).strip()))
        buffer = ""
    return found


def env_example(rel: str, source: str) -> list[Env]:
    found: list[Env] = []
    for number, line in enumerate(source.splitlines(), start=1):
        match = ENV_LINE.match(line)
        if match:
            found.append((match.group(1), "defined_env_example", rel, number))
    return found


def dockerfile(rel: str, source: str) -> tuple[list[Env], list[Wiring]]:
    envs: list[Env] = []
    wiring: list[Wiring] = []
    service = rel.rsplit("/", 1)[-1]
    for number, line in logical_lines(source):
        word, _, rest = line.partition(" ")
        word = word.upper()
        rest = rest.strip()
        if word in ("ENV", "ARG") and rest:
            names = re.findall(r"(?:^|\s)([A-Za-z_]\w*)=", rest) or [rest.split()[0]]
            envs.extend((name, "defined_dockerfile", rel, number) for name in names)
        elif word == "EXPOSE":
            wiring.extend(("expose", service, "port", port, rel, number) for port in rest.split())
        elif word == "HEALTHCHECK":
            wiring.append(("healthcheck", service, "cmd", rest, rel, number))
    return envs, wiring


def find_line(lines: list[str], pattern: str, start: int = 0) -> int:
    regex = re.compile(pattern)
    for index in range(start, len(lines)):
        if regex.search(lines[index]):
            return index + 1
    return start + 1


def as_dict(value: object) -> dict[str, Any]:
    return cast("dict[str, Any]", value) if isinstance(value, dict) else {}


def compose(rel: str, source: str) -> tuple[list[Env], list[Wiring]]:
    lines = source.splitlines()
    envs: list[Env] = []
    wiring: list[Wiring] = []
    for number, line in enumerate(lines, start=1):
        if line.lstrip().startswith("#"):
            continue
        envs.extend(
            (match.group(1) or match.group(2), "read_compose", rel, number)
            for match in COMPOSE_REF.finditer(line)
        )
    services = as_dict(as_dict(yaml.safe_load(source)).get("services"))
    for name, raw in services.items():
        spec = as_dict(raw)
        start = find_line(lines, rf"^\s+{re.escape(str(name))}:") - 1
        kind = "image" if "image" in spec else "build"
        wiring.append(("service", str(name), kind, str(spec.get(kind, "")), rel, start + 1))
        environment: object = spec.get("environment") or {}
        keys = (
            [str(item).split("=", 1)[0] for item in cast("list[Any]", environment)]
            if isinstance(environment, list)
            else [str(key) for key in as_dict(environment)]
        )
        for key in keys:
            line = find_line(lines, rf"\b{re.escape(key)}\b", start)
            envs.append((key, "defined_compose", rel, line))
        for port in cast("list[Any]", spec.get("ports") or []):
            line = find_line(lines, re.escape(str(port)), start)
            wiring.append(("ports", str(name), "port", str(port), rel, line))
        check = as_dict(spec.get("healthcheck"))
        if check:
            test = check.get("test", "")
            value = " ".join(map(str, cast("list[Any]", test))) if isinstance(test, list) else test
            line = find_line(lines, r"healthcheck:", start)
            wiring.append(("healthcheck", str(name), "test", str(value), rel, line))
    return envs, wiring


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    envs: list[Env] = []
    wiring: list[Wiring] = []
    for rel in walk_files(root, config):
        base = rel.rsplit("/", 1)[-1]
        if base == ".env.example":
            envs.extend(env_example(rel, (root / rel).read_text(encoding="utf-8")))
        elif base.startswith("Dockerfile") or base.endswith(".Dockerfile"):
            found_env, found_wiring = dockerfile(rel, (root / rel).read_text(encoding="utf-8"))
            envs.extend(found_env)
            wiring.extend(found_wiring)
        elif base in COMPOSE_NAMES:
            found_env, found_wiring = compose(rel, (root / rel).read_text(encoding="utf-8"))
            envs.extend(found_env)
            wiring.extend(found_wiring)
    insert_many(con, "INSERT INTO env_vars VALUES (?, ?, ?, ?)", envs)
    insert_many(con, "INSERT INTO infra_wiring VALUES (?, ?, ?, ?, ?, ?)", wiring)
    return len(envs) + len(wiring)
