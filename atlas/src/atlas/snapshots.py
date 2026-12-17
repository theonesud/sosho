import os
import re
import shutil
import tempfile
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import duckdb
from pydantic import BaseModel, ConfigDict

from atlas.ingest.shell import run_result

SNAPSHOTS_DIR = "snapshots"
INDEX_FILE = "index.json"
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9._-]+$")


class SnapshotError(Exception):
    pass


class GitInfo(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    sha: str
    short_sha: str
    branch: str
    subject: str
    committed_at: str
    dirty: bool


class SnapshotMeta(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str
    label: str
    created_at: str
    deep: bool
    repo_name: str | None
    git: GitInfo | None
    counts: dict[str, int]


class SnapshotIndex(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    items: list[SnapshotMeta] = []


class SnapshotDelta(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    key: str
    before: int
    after: int
    delta: int


class CommitEntry(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str
    short_sha: str
    subject: str
    committed_at: str
    is_head: bool
    cached: bool


def _validate_id(snap_id: str) -> str:
    if not snap_id or not SAFE_ID_RE.match(snap_id) or snap_id in {".", ".."}:
        raise SnapshotError(f"invalid snapshot id: {snap_id!r}")
    return snap_id


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", value.strip()).strip("-.")
    return cleaned[:40]


def _atomic_write_text(target: Path, text: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(f"{target.name}.tmp")
    with temp.open("w", encoding="utf-8") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, target)


def _git_out(args: list[str], root: Path) -> str:
    res = run_result(["git", *args], root)
    if res.returncode != 0:
        detail = res.stderr.strip() or res.stdout.strip() or f"exit {res.returncode}"
        raise SnapshotError(f"git {' '.join(args)} failed: {detail}")
    return res.stdout.strip()


def collect_git_info(root: Path) -> GitInfo | None:
    resolved = root.resolve()
    inside = run_result(["git", "rev-parse", "--is-inside-work-tree"], resolved)
    if inside.returncode != 0 or inside.stdout.strip() != "true":
        return None
    head = run_result(["git", "rev-parse", "--verify", "HEAD"], resolved)
    if head.returncode != 0:
        return None
    sha = head.stdout.strip()
    short_sha = _git_out(["rev-parse", "--short", "HEAD"], resolved)
    branch = _git_out(["rev-parse", "--abbrev-ref", "HEAD"], resolved)
    subject = _git_out(["log", "-1", "--format=%s"], resolved)
    committed_at = _git_out(["log", "-1", "--format=%cI"], resolved)
    status = run_result(["git", "status", "--porcelain"], resolved)
    dirty = bool(status.stdout.strip())
    return GitInfo(
        sha=sha,
        short_sha=short_sha,
        branch=branch,
        subject=subject,
        committed_at=committed_at,
        dirty=dirty,
    )


def _load_index(data: Path) -> list[SnapshotMeta]:
    path = data / SNAPSHOTS_DIR / INDEX_FILE
    if not path.is_file():
        return []
    try:
        return list(SnapshotIndex.model_validate_json(path.read_text(encoding="utf-8")).items)
    except ValueError as error:
        raise SnapshotError(f"corrupt snapshot index {path}: {error}") from error


def _save_index(data: Path, items: list[SnapshotMeta]) -> None:
    payload = SnapshotIndex(items=items).model_dump_json(indent=2) + "\n"
    _atomic_write_text(data / SNAPSHOTS_DIR / INDEX_FILE, payload)


def _unique_id(base_dir: Path, stamp: str, short_sha: str, label: str) -> str:
    slug = _slugify(label)
    stem = f"{stamp}-{short_sha}"
    if slug:
        stem = f"{stem}-{slug}"
    candidate = stem
    suffix = 2
    while (base_dir / candidate).exists():
        candidate = f"{stem}-{suffix}"
        suffix += 1
    return candidate


class _RawUiMeta(BaseModel):
    model_config = ConfigDict(extra="ignore")

    deep: bool = False
    repo_name: str | None = None
    counts: dict[str, int] = {}


class _RawUiRoot(BaseModel):
    model_config = ConfigDict(extra="ignore")

    meta: _RawUiMeta


def _extract_ui_meta(raw_ui: str) -> tuple[bool, str | None, dict[str, int]]:
    try:
        parsed = _RawUiRoot.model_validate_json(raw_ui)
    except ValueError as error:
        raise SnapshotError(f"invalid ui.json: {error}") from error
    return parsed.meta.deep, parsed.meta.repo_name, dict(parsed.meta.counts)


def save_snapshot(
    root: Path,
    data: Path,
    label: str = "",
    ui_path: Path | None = None,
    git_override: GitInfo | None = None,
) -> SnapshotMeta:
    resolved_root = root.resolve()
    resolved_data = data.resolve()
    source_ui = (ui_path or (resolved_data / "ui.json")).resolve()
    if not source_ui.is_file():
        raise SnapshotError(f"ui snapshot not found at {source_ui}, run atlas sync first")
    raw_ui = source_ui.read_text(encoding="utf-8")
    deep, repo_name, counts = _extract_ui_meta(raw_ui)
    git_info = git_override if git_override is not None else collect_git_info(resolved_root)
    now = datetime.now(UTC)
    stamp = now.strftime("%Y%m%d-%H%M%S")
    short_sha = git_info.short_sha if git_info is not None else "nogit"
    snap_root = resolved_data / SNAPSHOTS_DIR
    snap_id = _unique_id(snap_root, stamp, short_sha, label)
    snap_dir = snap_root / snap_id
    meta = SnapshotMeta(
        id=snap_id,
        label=label.strip(),
        created_at=now.isoformat(),
        deep=deep,
        repo_name=repo_name,
        git=git_info,
        counts=counts,
    )
    _atomic_write_text(snap_dir / "ui.json", raw_ui)
    _atomic_write_text(snap_dir / "meta.json", meta.model_dump_json(indent=2) + "\n")
    existing = _load_index(resolved_data)
    _save_index(resolved_data, [meta, *existing])
    return meta


def list_snapshots(data: Path) -> list[SnapshotMeta]:
    return _load_index(data.resolve())


def load_snapshot_ui(data: Path, snap_id: str) -> Path:
    safe_id = _validate_id(snap_id)
    ui_file = data.resolve() / SNAPSHOTS_DIR / safe_id / "ui.json"
    if not ui_file.is_file():
        raise SnapshotError(f"snapshot {safe_id!r} not found")
    return ui_file


def delete_snapshot(data: Path, snap_id: str) -> None:
    safe_id = _validate_id(snap_id)
    resolved_data = data.resolve()
    existing = _load_index(resolved_data)
    kept = [item for item in existing if item.id != safe_id]
    snap_dir = resolved_data / SNAPSHOTS_DIR / safe_id
    if len(kept) == len(existing) and not snap_dir.exists():
        raise SnapshotError(f"snapshot {safe_id!r} not found")
    if snap_dir.exists():
        shutil.rmtree(snap_dir)
    _save_index(resolved_data, kept)


def diff_snapshots(data: Path, before_id: str, after_id: str) -> list[SnapshotDelta]:
    resolved_data = data.resolve()
    before_safe = _validate_id(before_id)
    after_safe = _validate_id(after_id)
    by_id = {item.id: item for item in _load_index(resolved_data)}
    before_meta = by_id.get(before_safe)
    if before_meta is None:
        raise SnapshotError(f"snapshot {before_safe!r} not found")
    after_meta = by_id.get(after_safe)
    if after_meta is None:
        raise SnapshotError(f"snapshot {after_safe!r} not found")
    keys = sorted(set(before_meta.counts) | set(after_meta.counts))
    return [
        SnapshotDelta(
            key=key,
            before=before_meta.counts.get(key, 0),
            after=after_meta.counts.get(key, 0),
            delta=after_meta.counts.get(key, 0) - before_meta.counts.get(key, 0),
        )
        for key in keys
    ]


def list_git_commits(root: Path, data: Path, limit: int = 50) -> list[CommitEntry]:
    resolved_root = root.resolve()
    resolved_data = data.resolve()
    inside = run_result(["git", "rev-parse", "--is-inside-work-tree"], resolved_root)
    if inside.returncode != 0 or inside.stdout.strip() != "true":
        return []
    res = run_result(
        ["git", "log", "-n", str(limit), "--format=%H%x1f%h%x1f%cI%x1f%s"],
        resolved_root,
    )
    if res.returncode != 0:
        return []
    commits: list[CommitEntry] = []
    for idx, line in enumerate(res.stdout.splitlines()):
        parts = line.split("\x1f", 3)
        if len(parts) != 4:
            continue
        sha, short_sha, committed_at, subject = parts
        cached = (resolved_data / SNAPSHOTS_DIR / sha / "ui.json").is_file()
        commits.append(
            CommitEntry(
                id=sha,
                short_sha=short_sha,
                subject=subject,
                committed_at=committed_at,
                is_head=idx == 0,
                cached=cached,
            )
        )
    return commits


def _write_commit_cache(target_ui: Path, raw_ui: str, git_info: GitInfo | None) -> None:
    deep, repo_name, counts = _extract_ui_meta(raw_ui)
    meta = SnapshotMeta(
        id=target_ui.parent.name,
        label="",
        created_at=datetime.now(UTC).isoformat(),
        deep=deep,
        repo_name=repo_name,
        git=git_info,
        counts=counts,
    )
    _atomic_write_text(target_ui, raw_ui)
    _atomic_write_text(target_ui.parent / "meta.json", meta.model_dump_json(indent=2) + "\n")


def capture_commit_snapshot(
    root: Path,
    data: Path,
    ref: str,
    sync_fn: Callable[[Path, Path, bool], duckdb.DuckDBPyConnection],
    deep: bool = True,
) -> Path:
    resolved_root = root.resolve()
    resolved_data = data.resolve()
    sha = _git_out(["rev-parse", "--verify", f"{ref}^{{commit}}"], resolved_root)
    target_ui = resolved_data / SNAPSHOTS_DIR / sha / "ui.json"
    if target_ui.is_file():
        return target_ui
    head_info = collect_git_info(resolved_root)
    live_ui = resolved_data / "ui.json"
    if head_info is not None and head_info.sha == sha and not head_info.dirty and live_ui.is_file():
        _write_commit_cache(target_ui, live_ui.read_text(encoding="utf-8"), head_info)
        return target_ui
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        ws = tmp_path / "ws"
        ws_data = tmp_path / "ws_data"
        _git_out(["worktree", "add", "--detach", str(ws), sha], resolved_root)
        try:
            con = sync_fn(ws, ws_data, deep)
            con.close()
            raw_ui = (ws_data / "ui.json").read_text(encoding="utf-8")
            ws_git = collect_git_info(ws)
            _write_commit_cache(target_ui, raw_ui, ws_git)
        finally:
            run_result(["git", "worktree", "remove", "--force", str(ws)], resolved_root)
    return target_ui
