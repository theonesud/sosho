import re
from pathlib import Path

from sosho_flow.errors import NodeError

UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


def safe_part(name: str) -> str:
    return UNSAFE.sub("_", name).lstrip(".") or "_"


def inside(root: Path, *parts: str) -> Path:
    base = root.expanduser().resolve()
    path = base.joinpath("flow", *(safe_part(part) for part in parts))
    if not path.is_relative_to(base):
        raise NodeError(f"The folder {path} is outside {base}.")
    return path


def run_folder(runs_dir: Path, run_id: str) -> Path:
    return inside(runs_dir, run_id)


def log_folder(runs_dir: Path, run_id: str, node_id: str, attempt: int) -> Path:
    return inside(runs_dir, "logs", run_id, f"{node_id}-{attempt}")
