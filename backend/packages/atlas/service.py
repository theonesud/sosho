import json
from pathlib import Path

from pydantic import JsonValue


class SnapshotNotFoundError(Exception):
    pass


class SnapshotInvalidError(Exception):
    pass


def load_snapshot(atlas_data_dir: Path) -> JsonValue:
    path = atlas_data_dir / "ui.json"
    if not path.is_file():
        raise SnapshotNotFoundError(
            "Atlas snapshot not found. Run cd atlas && uv run atlas sync --deep."
        )
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SnapshotInvalidError(f"Atlas snapshot is not valid JSON: {error}") from error
