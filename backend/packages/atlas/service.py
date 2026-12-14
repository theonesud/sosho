import json
import threading
from pathlib import Path


class SnapshotNotFoundError(Exception):
    pass


class SnapshotInvalidError(Exception):
    pass


_SNAPSHOT_CACHE_LOCK = threading.Lock()
_SNAPSHOT_CACHE: dict[Path, tuple[int, int, bytes, str]] = {}


def load_snapshot_bytes(atlas_data_dir: Path) -> tuple[bytes, str]:
    path = (atlas_data_dir / "ui.json").resolve()
    try:
        st = path.stat()
    except OSError as error:
        with _SNAPSHOT_CACHE_LOCK:
            _SNAPSHOT_CACHE.pop(path, None)
        raise SnapshotNotFoundError("Atlas snapshot not found. Run atlas sync --deep.") from error
    if not path.is_file():
        with _SNAPSHOT_CACHE_LOCK:
            _SNAPSHOT_CACHE.pop(path, None)
        raise SnapshotNotFoundError("Atlas snapshot not found. Run atlas sync --deep.")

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
