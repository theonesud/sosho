import hashlib
from pathlib import Path
from typing import Any, cast

import duckdb
import yaml

from atlas.ingest.files import copy_rows

Row = tuple[str, str, str, str, str, str, str]


def target_hash(root: Path, target: str) -> str:
    path = root / target
    digest = hashlib.sha256()
    if path.is_file():
        digest.update(path.read_bytes())
        return digest.hexdigest()[:16]
    if path.is_dir():
        for child in sorted(p for p in path.rglob("*") if p.is_file()):
            digest.update(child.relative_to(path).as_posix().encode() + b"\0")
            digest.update(child.read_bytes() + b"\0")
        return digest.hexdigest()[:16]
    return ""


def note_row(item: dict[str, Any], root: Path, default_ref: str) -> Row | None:
    target = str(item.get("target", "")).strip()
    summary = str(item.get("summary", "")).strip()
    if not target or not summary:
        return None
    note_id = str(item.get("id") or f"{default_ref}:{target}")
    saved_hash = str(item.get("target_hash", "")).strip()
    constraints = str(item.get("constraints", "")).strip()
    source_ref = str(item.get("source_ref") or default_ref).strip()
    cur = target_hash(root, target)
    return (note_id, target, saved_hash, cur, summary, constraints, source_ref)


def load_yaml_notes(path: Path, root: Path) -> list[Row]:
    if not path.is_file():
        return []
    try:
        loaded: object = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError:
        return []
    raw_items: object = (
        cast("dict[str, Any]", loaded).get("notes", []) if isinstance(loaded, dict) else loaded
    )
    items = cast("list[Any]", raw_items) if isinstance(raw_items, list) else []
    rel = path.relative_to(root).as_posix() if path.is_relative_to(root) else path.name
    rows: list[Row] = []
    for raw in items:
        if isinstance(raw, dict):
            row = note_row(cast("dict[str, Any]", raw), root, rel)
            if row is not None:
                rows.append(row)
    return rows


def parse_frontmatter(text: str) -> dict[str, Any]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
    if end is None:
        return {}
    try:
        loaded: object = yaml.safe_load("\n".join(lines[1:end]))
    except yaml.YAMLError:
        return {}
    return cast("dict[str, Any]", loaded) if isinstance(loaded, dict) else {}


def load_adr_notes(root: Path) -> list[Row]:
    adr_dir = root / "docs" / "adr"
    if not adr_dir.is_dir():
        return []
    rows: list[Row] = []
    for path in sorted(adr_dir.glob("*.md")):
        meta = parse_frontmatter(path.read_text(encoding="utf-8", errors="replace"))
        if not meta:
            continue
        rel = path.relative_to(root).as_posix()
        row = note_row(meta, root, rel)
        if row is not None:
            rows.append(row)
    return rows


def ingest(con: duckdb.DuckDBPyConnection, root: Path, data: Path) -> int:
    yaml_paths = list(dict.fromkeys([data / "intent.yaml", root / ".atlas" / "intent.yaml"]))
    rows: list[Row] = []
    for path in yaml_paths:
        rows.extend(load_yaml_notes(path, root))
    rows.extend(load_adr_notes(root))
    copy_rows(con, "intent_notes", rows)
    return len(rows)
