import json
import shutil
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from atlas.ingest.shell import run_result

CHECKPOINTS_FILE = "checkpoints.json"


class VcsError(Exception):
    pass


class Checkpoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    backend: str
    ref: str
    created_at: str


class CheckpointStore(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: dict[str, Checkpoint] = {}


def detect_backend(root: Path) -> str:
    if shutil.which("jj") is not None and (root / ".jj").is_dir():
        return "jj"
    return "git"


def load_checkpoints(data: Path) -> dict[str, Checkpoint]:
    path = data / CHECKPOINTS_FILE
    if not path.is_file():
        return {}
    try:
        return CheckpointStore.model_validate_json(path.read_text(encoding="utf-8")).items
    except ValueError as error:
        raise VcsError(f"corrupt checkpoint store {path}: {error}") from error


def save_checkpoints(data: Path, items: dict[str, Checkpoint]) -> None:
    data.mkdir(parents=True, exist_ok=True)
    payload = {"items": {k: v.model_dump() for k, v in sorted(items.items())}}
    (data / CHECKPOINTS_FILE).write_text(
        json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def must_run(args: list[str], root: Path, env: dict[str, str] | None = None) -> str:
    res = run_result(args, root, env)
    if res.returncode != 0:
        detail = res.stderr.strip() or res.stdout.strip() or f"exit {res.returncode}"
        raise VcsError(f"{args[0]} failed: {detail}")
    return res.stdout


def data_prefix(root: Path, data: Path) -> str | None:
    if data.is_relative_to(root):
        rel = data.relative_to(root).as_posix()
        return None if rel == "." else rel
    return None


def under_data(rel: str, prefix: str | None) -> bool:
    return prefix is not None and (rel == prefix or rel.startswith(f"{prefix}/"))


def jj_snapshot(root: Path) -> str:
    must_run(["jj", "status"], root)
    args = ["jj", "op", "log", "--limit", "1", "--no-graph", "-T", "self.id()"]
    return must_run(args, root).strip()


def git_snapshot(root: Path, data: Path, label: str) -> str:
    inside = run_result(["git", "rev-parse", "--is-inside-work-tree"], root)
    if inside.returncode != 0 or inside.stdout.strip() != "true":
        raise VcsError(f"{root} is not a git work tree")
    prefix = data_prefix(root, data)
    head = run_result(["git", "rev-parse", "--verify", "HEAD"], root)
    with tempfile.TemporaryDirectory() as tmp:
        env = {"GIT_INDEX_FILE": str(Path(tmp) / "index")}
        if head.returncode == 0:
            must_run(["git", "read-tree", "HEAD"], root, env)
        add_args = ["git", "add", "-A", "--", "."]
        if prefix:
            add_args.append(f":(exclude){prefix}")
        must_run(add_args, root, env)
        tree = must_run(["git", "write-tree"], root, env).strip()
        commit_args = ["git", "commit-tree", tree, "-m", f"atlas checkpoint {label}"]
        if head.returncode == 0:
            commit_args += ["-p", head.stdout.strip()]
        return must_run(commit_args, root, env).strip()


def create_checkpoint(root: Path, data: Path, label: str = "last") -> Checkpoint:
    root, data = root.resolve(), data.resolve()
    backend = detect_backend(root)
    ref = jj_snapshot(root) if backend == "jj" else git_snapshot(root, data, label)
    cp = Checkpoint(
        label=label,
        backend=backend,
        ref=ref,
        created_at=datetime.now(UTC).isoformat(),
    )
    items = load_checkpoints(data)
    items[label] = cp
    items["last"] = cp
    save_checkpoints(data, items)
    return cp


def git_restore(root: Path, data: Path, ref: str) -> None:
    prefix = data_prefix(root, data)
    snap_files = set(must_run(["git", "ls-tree", "-r", "--name-only", ref], root).splitlines())
    untracked = must_run(["git", "ls-files", "-o", "--exclude-standard"], root).splitlines()
    tracked = must_run(["git", "ls-files"], root).splitlines()
    for rel in (set(untracked) | set(tracked)) - snap_files:
        if under_data(rel, prefix):
            continue
        target = root / rel
        if target.is_file() or target.is_symlink():
            target.unlink()
    if snap_files:
        must_run(["git", "checkout", ref, "--", "."], root)
    head = run_result(["git", "rev-parse", "--verify", "HEAD"], root)
    if head.returncode == 0:
        must_run(["git", "reset", "--mixed", "HEAD"], root)


def restore_checkpoint(root: Path, data: Path, label: str = "last") -> Checkpoint:
    root, data = root.resolve(), data.resolve()
    items = load_checkpoints(data)
    cp = items.get(label)
    if cp is None:
        raise VcsError(f"checkpoint {label!r} not found in {data / CHECKPOINTS_FILE}")
    if cp.backend == "jj":
        must_run(["jj", "op", "restore", cp.ref], root)
    else:
        git_restore(root, data, cp.ref)
    return cp
