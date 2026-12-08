import mimetypes
import os
from datetime import UTC, datetime
from pathlib import Path

from backend.common.errors import InvalidError
from backend.database.workflow.records import Record
from backend.packages.workflow.domain.errors import NotFoundError
from backend.packages.workflow.engine.paths import run_folder

FILE_LIMIT = 1000
DEFAULT_MEDIA_TYPE = "application/octet-stream"


class RunFile(Record):
    path: str
    name: str
    size: int
    media_type: str
    modified_at: datetime


def media_type_of(path: Path) -> str:
    return mimetypes.guess_type(path.name)[0] or DEFAULT_MEDIA_TYPE


def _inside(folder: Path, path: Path) -> Path | None:
    resolved = path.resolve()
    return resolved if resolved.is_relative_to(folder) and resolved.is_file() else None


def list_run_files(runs_dir: Path, run_id: str) -> list[RunFile]:
    folder = run_folder(runs_dir, run_id).resolve()
    found: list[RunFile] = []
    for root, _, names in os.walk(folder):
        for name in names:
            real = _inside(folder, Path(root, name))
            if real is None:
                continue
            info = real.stat()
            found.append(
                RunFile(
                    path=Path(root, name).relative_to(folder).as_posix(),
                    name=name,
                    size=info.st_size,
                    media_type=media_type_of(real),
                    modified_at=datetime.fromtimestamp(info.st_mtime, UTC),
                )
            )
    return sorted(found, key=lambda item: item.path)[:FILE_LIMIT]


def resolve_run_file(runs_dir: Path, run_id: str, relative: str) -> Path:
    folder = run_folder(runs_dir, run_id).resolve()
    if "\0" in relative or Path(relative).is_absolute():
        raise InvalidError("path_refused", "The path is not inside the run folder.")
    target = (folder / relative).resolve()
    if not target.is_relative_to(folder):
        raise InvalidError("path_refused", "The path is not inside the run folder.")
    if not target.is_file():
        raise NotFoundError(f"Run {run_id} has no file {relative}.")
    return target
