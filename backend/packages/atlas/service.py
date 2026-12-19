import asyncio
import hashlib
import json
import re
import shutil
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

SAFE_SNAPSHOT_ID = re.compile(r"^[a-zA-Z0-9._-]+$")


class SnapshotNotFoundError(Exception):
    pass


class SnapshotInvalidError(Exception):
    pass


class RepoNotFoundError(Exception):
    pass


class InvalidRepoPathError(Exception):
    pass


class SnapshotRefreshError(Exception):
    pass


class InvalidBrowsePathError(Exception):
    pass


class InvalidSnapshotIdError(Exception):
    pass


@dataclass(frozen=True)
class AtlasRepo:
    id: str
    name: str
    path: Path
    data_dir: Path
    is_default: bool
    has_snapshot: bool
    generated_at: str | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "path": str(self.path),
            "data_dir": str(self.data_dir),
            "graph_path": str(self.data_dir / "ui.json"),
            "is_default": self.is_default,
            "has_snapshot": self.has_snapshot,
            "generated_at": self.generated_at,
        }


_SNAPSHOT_CACHE_LOCK = threading.Lock()
_SNAPSHOT_CACHE: dict[Path, tuple[int, int, bytes, str]] = {}
_REGISTRY_LOCK = threading.Lock()


def _load_json_bytes_with_etag(path: Path, missing_msg: str) -> tuple[bytes, str]:
    try:
        st = path.stat()
    except OSError as error:
        with _SNAPSHOT_CACHE_LOCK:
            _SNAPSHOT_CACHE.pop(path, None)
        raise SnapshotNotFoundError(missing_msg) from error
    if not path.is_file():
        with _SNAPSHOT_CACHE_LOCK:
            _SNAPSHOT_CACHE.pop(path, None)
        raise SnapshotNotFoundError(missing_msg)

    with _SNAPSHOT_CACHE_LOCK:
        cached = _SNAPSHOT_CACHE.get(path)
        if cached is not None and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
            return cached[2], cached[3]

    try:
        raw_bytes = path.read_bytes()
        json.loads(raw_bytes.decode("utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise SnapshotInvalidError(f"Atlas snapshot is not valid JSON: {error}") from error

    etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    with _SNAPSHOT_CACHE_LOCK:
        _SNAPSHOT_CACHE[path] = (st.st_mtime_ns, st.st_size, raw_bytes, etag)
    return raw_bytes, etag


def load_snapshot_bytes(atlas_data_dir: Path) -> tuple[bytes, str]:
    path = (atlas_data_dir / "ui.json").resolve()
    return _load_json_bytes_with_etag(path, "Atlas snapshot not found. Run atlas sync --deep.")


def _validate_snapshot_id(snap_id: str) -> str:
    if not snap_id or not SAFE_SNAPSHOT_ID.match(snap_id) or snap_id in {".", ".."}:
        raise InvalidSnapshotIdError(f"Invalid snapshot id: {snap_id}")
    return snap_id


async def _run_git(repo: AtlasRepo, *args: str) -> str | None:
    git_bin = shutil.which("git")
    if git_bin is None:
        return None
    proc = await asyncio.create_subprocess_exec(
        git_bin,
        *args,
        cwd=repo.path,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, _ = await proc.communicate()
    if proc.returncode != 0:
        return None
    return stdout.decode("utf-8", errors="replace")


async def list_git_commits(
    repo: AtlasRepo, limit: int = 50, offset: int = 0, q: str | None = None
) -> tuple[list[dict[str, Any]], bool]:
    head = await _run_git(repo, "rev-parse", "HEAD")
    head_sha = head.strip() if head else ""
    needle = (q or "").strip().lower()
    log_format = "--format=%H%x1f%h%x1f%cI%x1f%s"
    if needle:
        out = await _run_git(repo, "log", log_format)
    else:
        out = await _run_git(repo, "log", "--skip", str(offset), "-n", str(limit + 1), log_format)
    if out is None:
        return [], False
    rows: list[list[str]] = []
    for line in out.splitlines():
        parts = line.split("\x1f", 3)
        if len(parts) != 4:
            continue
        if needle and needle not in parts[3].lower() and not parts[0].startswith(needle):
            continue
        rows.append(parts)
    if needle:
        rows = rows[offset:]
    has_more = len(rows) > limit
    commits: list[dict[str, Any]] = []
    for sha, short_sha, committed_at, subject in rows[:limit]:
        commits.append(
            {
                "id": sha,
                "short_sha": short_sha,
                "subject": subject,
                "committed_at": committed_at,
                "is_head": sha == head_sha,
                "cached": (repo.data_dir / "snapshots" / sha / "ui.json").is_file(),
            }
        )
    return commits, has_more


def load_saved_snapshot_bytes(atlas_data_dir: Path, snap_id: str) -> tuple[bytes, str]:
    safe_id = _validate_snapshot_id(snap_id)
    path = (atlas_data_dir / "snapshots" / safe_id / "ui.json").resolve()
    return _load_json_bytes_with_etag(path, f"Snapshot not found: {safe_id}")


def _read_generated_at(data_dir: Path) -> tuple[bool, str | None]:
    ui_path = data_dir / "ui.json"
    if not ui_path.is_file():
        return False, None
    try:
        parsed: object = json.loads(ui_path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            parsed_dict = cast("dict[str, Any]", parsed)
            meta = parsed_dict.get("meta")
            if isinstance(meta, dict):
                meta_dict = cast("dict[str, Any]", meta)
                gen = meta_dict.get("generated_at")
                return True, str(gen) if gen else None
    except (OSError, json.JSONDecodeError):
        return True, None
    return True, None


def _registry_path(atlas_data_dir: Path) -> Path:
    return atlas_data_dir / "repos.json"


def _load_registry(atlas_data_dir: Path) -> list[dict[str, str]]:
    path = _registry_path(atlas_data_dir)
    if not path.is_file():
        return []
    try:
        data: object = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(data, list):
        return []
    out: list[dict[str, str]] = []
    for raw in cast("list[object]", data):
        if not isinstance(raw, dict):
            continue
        item = cast("dict[str, Any]", raw)
        rid, name, repo_path = item.get("id"), item.get("name"), item.get("path")
        if isinstance(rid, str) and isinstance(name, str) and isinstance(repo_path, str):
            entry: dict[str, str] = {"id": rid, "name": name, "path": repo_path}
            custom_dir = item.get("data_dir")
            if isinstance(custom_dir, str):
                entry["data_dir"] = custom_dir
            out.append(entry)
    return out


def _save_registry(atlas_data_dir: Path, entries: list[dict[str, str]]) -> None:
    atlas_data_dir.mkdir(parents=True, exist_ok=True)
    _registry_path(atlas_data_dir).write_text(
        json.dumps(entries, indent=2) + "\n", encoding="utf-8"
    )


def _make_repo(repo_id: str, name: str, path: Path, data_dir: Path, is_default: bool) -> AtlasRepo:
    has_snap, gen_at = _read_generated_at(data_dir)
    return AtlasRepo(
        id=repo_id,
        name=name,
        path=path,
        data_dir=data_dir,
        is_default=is_default,
        has_snapshot=has_snap,
        generated_at=gen_at,
    )


def list_repos(atlas_data_dir: Path) -> list[AtlasRepo]:
    with _REGISTRY_LOCK:
        entries = _load_registry(atlas_data_dir)
    repos: list[AtlasRepo] = []
    for entry in entries:
        rid = entry["id"]
        custom_dir = entry.get("data_dir")
        data_dir = Path(custom_dir) if custom_dir else atlas_data_dir / "repos" / rid
        repos.append(_make_repo(rid, entry["name"], Path(entry["path"]), data_dir, False))
    return repos


def resolve_repo(atlas_data_dir: Path, repo_id: str | None) -> AtlasRepo:
    repos = list_repos(atlas_data_dir)
    if not repos:
        raise RepoNotFoundError("No repository is registered")
    target = repo_id or repos[0].id
    for repo in repos:
        if repo.id == target:
            return repo
    raise RepoNotFoundError(f"Repository not found: {target}")


def register_repo(
    atlas_data_dir: Path,
    raw_path: str,
    graph_dir: str | None = None,
) -> AtlasRepo:
    candidate = Path(raw_path.strip()).expanduser()
    if not raw_path.strip() or not candidate.is_dir():
        raise InvalidRepoPathError(f"Folder does not exist: {raw_path}")
    resolved = candidate.resolve()
    slug = re.sub(r"[^a-z0-9]+", "-", resolved.name.lower()).strip("-") or "repo"
    digest = hashlib.sha256(str(resolved).encode("utf-8")).hexdigest()[:8]
    repo_id = f"{slug[:24]}-{digest}"
    custom_dir = graph_dir.strip() if graph_dir else ""
    target_dir = (
        Path(custom_dir).expanduser().resolve()
        if custom_dir
        else atlas_data_dir / "repos" / repo_id
    )
    with _REGISTRY_LOCK:
        entries = _load_registry(atlas_data_dir)
        for entry in entries:
            if Path(entry["path"]).resolve() == resolved:
                rid = entry["id"]
                existing_dir = (
                    Path(entry["data_dir"])
                    if "data_dir" in entry
                    else atlas_data_dir / "repos" / rid
                )
                return _make_repo(rid, entry["name"], resolved, existing_dir, False)
        record: dict[str, str] = {
            "id": repo_id,
            "name": resolved.name or repo_id,
            "path": str(resolved),
        }
        if custom_dir:
            record["data_dir"] = str(target_dir)
        entries.append(record)
        _save_registry(atlas_data_dir, entries)
    return _make_repo(repo_id, resolved.name or repo_id, resolved, target_dir, False)


def unregister_repo(atlas_data_dir: Path, repo_id: str) -> None:
    with _REGISTRY_LOCK:
        entries = _load_registry(atlas_data_dir)
        kept = [e for e in entries if e["id"] != repo_id]
        if len(kept) == len(entries):
            raise RepoNotFoundError(f"Repository not found: {repo_id}")
        _save_registry(atlas_data_dir, kept)


def browse_folder(raw_path: str | None) -> dict[str, Any]:
    target = Path(raw_path) if raw_path else Path("/")
    if not target.is_absolute() or not target.is_dir():
        raise InvalidBrowsePathError(f"Folder does not exist: {raw_path}")
    resolved = target.resolve()
    entries: list[dict[str, Any]] = []
    try:
        children = list(resolved.iterdir())
    except OSError as error:
        raise InvalidBrowsePathError(f"Folder is not readable: {raw_path}") from error
    for child in children:
        if child.name.startswith("."):
            continue
        try:
            if not child.is_dir():
                continue
            is_repo = (child / ".git").exists()
        except OSError:
            continue
        entries.append({"name": child.name, "path": str(child), "is_repo": is_repo})
    entries.sort(key=lambda item: item["name"].lower())
    parent = None if resolved == resolved.parent else str(resolved.parent)
    return {"path": str(resolved), "parent": parent, "entries": entries}


MIGRATION_MARKER = ".migrated-v1"


def _legacy_entries(legacy_dir: Path, root_path: Path) -> list[tuple[Path, Path]]:
    if not _registry_path(legacy_dir).is_file():
        return [(root_path, legacy_dir)]
    found: list[tuple[Path, Path]] = []
    for entry in _load_registry(legacy_dir):
        custom_dir = entry.get("data_dir")
        source = Path(custom_dir) if custom_dir else legacy_dir / "repos" / entry["id"]
        found.append((Path(entry["path"]), source))
    return found


def migrate_legacy_data(atlas_data_dir: Path, legacy_dir: Path, root_path: Path) -> list[str]:
    marker = atlas_data_dir / MIGRATION_MARKER
    if marker.exists():
        return []
    migrated: list[str] = []
    for repo_path, source in _legacy_entries(legacy_dir, root_path):
        if not (source / "ui.json").is_file() or not repo_path.is_dir():
            continue
        repo = register_repo(atlas_data_dir, str(repo_path))
        repo.data_dir.mkdir(parents=True, exist_ok=True)
        if not (repo.data_dir / "ui.json").exists():
            shutil.copy2(source / "ui.json", repo.data_dir / "ui.json")
            if (source / "snapshots").is_dir():
                shutil.copytree(
                    source / "snapshots", repo.data_dir / "snapshots", dirs_exist_ok=True
                )
        migrated.append(repo.id)
    atlas_data_dir.mkdir(parents=True, exist_ok=True)
    marker.write_text("migrated\n", encoding="utf-8")
    return migrated


async def refresh_repo(
    repo: AtlasRepo, atlas_project_dir: Path, deep: bool = True
) -> tuple[bytes, str]:
    repo.data_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        "uv",
        "run",
        "--project",
        str(atlas_project_dir),
        "atlas",
        "sync",
        "--root",
        str(repo.path),
        "--data",
        str(repo.data_dir),
    ]
    if deep:
        cmd.append("--deep")
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        detail = stderr.decode("utf-8", errors="replace").strip() or "Atlas sync failed"
        raise SnapshotRefreshError(detail)
    return await asyncio.to_thread(load_snapshot_bytes, repo.data_dir)


async def load_or_capture_commit_snapshot(
    repo: AtlasRepo, atlas_project_dir: Path, snap_id: str, deep: bool = True
) -> tuple[bytes, str]:
    safe_id = _validate_snapshot_id(snap_id)
    try:
        return await asyncio.to_thread(load_saved_snapshot_bytes, repo.data_dir, safe_id)
    except SnapshotNotFoundError:
        pass
    cmd = [
        "uv",
        "run",
        "--project",
        str(atlas_project_dir),
        "atlas",
        "snapshot",
        "capture",
        safe_id,
        "--root",
        str(repo.path),
        "--data",
        str(repo.data_dir),
        "--deep" if deep else "--no-deep",
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        detail = stderr.decode("utf-8", errors="replace").strip() or "Snapshot capture failed"
        raise SnapshotRefreshError(detail)
    return await asyncio.to_thread(load_saved_snapshot_bytes, repo.data_dir, safe_id)
