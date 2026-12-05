import re
import shutil
from pathlib import Path

from backend.packages.workflow.domain.errors import NodeError

UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


def safe_part(name: str) -> str:
    return UNSAFE.sub("_", name).lstrip(".") or "_"


def inside(root: Path, *parts: str) -> Path:
    base = root.expanduser().resolve()
    path = base.joinpath("workflow", *(safe_part(part) for part in parts))
    if not path.is_relative_to(base):
        raise NodeError(f"The folder {path} is outside {base}.")
    return path


def run_folder(runs_dir: Path, run_id: str) -> Path:
    return inside(runs_dir, run_id)


def log_folder(runs_dir: Path, run_id: str, node_id: str, attempt: int) -> Path:
    return inside(runs_dir, "logs", run_id, f"{node_id}-{attempt}")


def remove_run_folders(runs_dir: Path, run_ids: list[str]) -> int:
    removed = 0
    for run_id in run_ids:
        for folder in (run_folder(runs_dir, run_id), inside(runs_dir, "logs", run_id)):
            if folder.is_dir() and not folder.is_symlink():
                shutil.rmtree(folder)
                removed += 1
    return removed
