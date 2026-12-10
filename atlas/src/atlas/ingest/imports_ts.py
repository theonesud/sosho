import json
import re
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import insert_many, unit_of
from atlas.ingest.linters import as_list, run

Edge = tuple[str, str, str, bool, int]
Module = tuple[str, str, str, int]
DEPCRUISE = Path(__file__).resolve().parents[3] / "node_modules" / ".bin" / "depcruise"


def exclusion(config: Config) -> str:
    dirs = "|".join(re.escape(d) for d in config.exclude_dirs)
    paths = "|".join(re.escape(p) for p in config.exclude_paths)
    return f"(^|/)({dirs})/|^({paths})(/|$)"


def package_name(specifier: str) -> str:
    parts = specifier.split("/")
    return "/".join(parts[:2]) if specifier.startswith("@") else parts[0]


def dependency_edge(src: str, dep: dict[str, Any]) -> Edge | None:
    specifier = str(dep.get("module", ""))
    types = cast("list[str]", dep.get("dependencyTypes") or [])
    internal = "local" in types and not dep.get("couldNotResolve") and not dep.get("coreModule")
    if internal:
        return ("ts", src, str(dep["resolved"]), False, 0)
    if specifier.startswith("."):
        return None
    return ("ts", src, package_name(specifier), True, 0)


def project_rows(root: Path, project: str, config: Config) -> tuple[list[Module], list[Edge]]:
    if not (root / project / "tsconfig.json").is_file():
        raise RuntimeError(f"{project}/tsconfig.json not found. Fix ts_projects in atlas.toml.")
    args = [str(DEPCRUISE), project, "--no-config", "--output-type", "json"]
    args += ["--ts-config", f"{project}/tsconfig.json", "--exclude", exclusion(config)]
    data = json.loads(run(args, root) or "{}")
    modules: list[Module] = []
    edges: dict[Edge, None] = {}
    items = as_list(cast("dict[str, Any]", data).get("modules"))
    if not items:
        raise RuntimeError(f"dependency-cruiser found no modules in {project}.")
    for item in items:
        src = str(item["source"])
        path = root / src
        if not path.is_file():
            continue
        loc = len(path.read_bytes().splitlines())
        modules.append(("ts", src, unit_of(src, config.unit_depth), loc))
        for dep in as_list(item.get("dependencies")):
            edge = dependency_edge(src, dep)
            if edge is not None and edge[1] != edge[2]:
                edges[edge] = None
    return modules, list(edges)


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    if not DEPCRUISE.is_file():
        raise RuntimeError("dependency-cruiser not found. Run: pnpm --dir atlas install")
    total = 0
    for project in config.ts_projects:
        modules, edges = project_rows(root, project, config)
        insert_many(con, "INSERT INTO modules VALUES (?, ?, ?, ?)", modules)
        insert_many(con, "INSERT INTO module_edges VALUES (?, ?, ?, ?, ?)", edges)
        total += len(edges)
    return total
