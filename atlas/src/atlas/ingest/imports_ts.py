import json
import re
from pathlib import Path
from typing import Any, cast

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, tracked_files, unit_of
from atlas.ingest.linters import as_list
from atlas.ingest.shell import run_result

Edge = tuple[str, str, str, bool, int]
Module = tuple[str, str, str, int]
SOURCE_SUFFIXES = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")
DEPCRUISE = Path(__file__).resolve().parents[3] / "node_modules" / ".bin" / "depcruise"


def exclusion(config: Config) -> str:
    dirs = "|".join(re.escape(d) for d in config.exclude_dirs)
    paths = "|".join(re.escape(p) for p in config.exclude_paths)
    return f"(^|/)({dirs})/|^({paths})(/|$)"


def package_name(specifier: str) -> str:
    parts = specifier.split("/")
    return "/".join(parts[:2]) if specifier.startswith("@") else parts[0]


def dependency_edge(src: str, dep: dict[str, Any], known: set[str]) -> Edge | None:
    specifier = str(dep.get("module", ""))
    types = cast("list[str]", dep.get("dependencyTypes") or [])
    internal = "local" in types and not dep.get("couldNotResolve") and not dep.get("coreModule")
    if internal:
        if str(dep["resolved"]) not in known:
            return None
        return ("ts", src, str(dep["resolved"]), False, 0)
    if specifier.startswith("."):
        return None
    return ("ts", src, package_name(specifier), True, 0)


def project_rows(
    root: Path, project: str, config: Config, tracked: list[str]
) -> tuple[list[Module], list[Edge]]:
    if not (root / project / "tsconfig.json").is_file():
        raise RuntimeError(f"{project}/tsconfig.json not found. Fix ts_projects in atlas.toml.")
    files = [f for f in tracked if f.startswith(f"{project}/") and f.endswith(SOURCE_SUFFIXES)]
    if not files:
        raise RuntimeError(f"{project} has no tracked source files. Fix ts_projects in atlas.toml.")
    known = set(tracked)
    args = [str(DEPCRUISE), *files, "--no-config", "--output-type", "json"]
    args += ["--ts-config", f"{project}/tsconfig.json", "--exclude", exclusion(config)]
    res = run_result(args, root)
    if res.returncode != 0 and not res.stdout.strip():
        err = res.stderr.strip().splitlines()
        hint = f" ({err[-1]})" if err else ""
        raise RuntimeError(f"dependency-cruiser failed for {project}{hint}")
    data = json.loads(res.stdout or "{}")
    modules: list[Module] = []
    edges: dict[Edge, None] = {}
    items = as_list(cast("dict[str, Any]", data).get("modules"))
    if not items:
        err = res.stderr.strip().splitlines()
        hint = f" ({err[-1]})" if err else ""
        raise RuntimeError(f"dependency-cruiser found no modules in {project}{hint}.")
    for item in items:
        src = str(item["source"])
        path = root / src
        if src not in known or not path.is_file():
            continue
        loc = len(path.read_bytes().splitlines())
        modules.append(("ts", src, unit_of(src, config.unit_depth), loc))
        for dep in as_list(item.get("dependencies")):
            edge = dependency_edge(src, dep, known)
            if edge is not None and edge[1] != edge[2]:
                edges[edge] = None
    return modules, list(edges)


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    if not DEPCRUISE.is_file():
        raise RuntimeError("dependency-cruiser not found. Run: pnpm --dir atlas install")
    total = 0
    tracked = tracked_files(root)
    for project in config.ts_projects:
        modules, edges = project_rows(root, project, config, tracked)
        copy_rows(con, "modules", modules)
        copy_rows(con, "module_edges", edges)
        total += len(edges)
    return total
