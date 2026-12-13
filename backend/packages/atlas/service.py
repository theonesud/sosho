import json
from pathlib import Path

from pydantic import JsonValue


class SnapshotNotFoundError(Exception):
    pass


class SnapshotInvalidError(Exception):
    pass


class SnippetInvalidError(Exception):
    pass


class SnippetForbiddenError(Exception):
    pass


class SnippetNotFoundError(Exception):
    pass


SECRET_NAMES = frozenset({"id_rsa", "id_ed25519"})
SECRET_SUFFIXES = (".pem", ".key", ".p12", ".pfx")


def _is_forbidden_path(rel_path: Path) -> bool:
    for part in rel_path.parts:
        lower = part.lower()
        if lower == ".git" or lower.startswith(".env"):
            return True
        if lower.startswith("secrets.") or lower in SECRET_NAMES:
            return True
        if lower.endswith(SECRET_SUFFIXES):
            return True
    return False


def read_code_snippet(
    repo_root: Path,
    file_path: str,
    start_line: int,
    end_line: int,
) -> dict[str, object]:
    if not file_path or start_line < 1 or end_line < start_line:
        raise SnippetInvalidError("Invalid snippet line range or file path.")
    raw_rel = Path(file_path)
    if raw_rel.is_absolute() or ".." in raw_rel.parts:
        raise SnippetForbiddenError("Path traversal is not allowed.")
    root_resolved = repo_root.resolve()
    candidate = (root_resolved / raw_rel).resolve()
    if not candidate.is_relative_to(root_resolved):
        raise SnippetForbiddenError("Path is outside the repository root.")
    rel = candidate.relative_to(root_resolved)
    if _is_forbidden_path(rel) or _is_forbidden_path(raw_rel):
        raise SnippetForbiddenError("Access to secret files is forbidden.")
    if not candidate.is_file():
        raise SnippetNotFoundError(f"File not found: {file_path}")
    clamped_end = min(end_line, start_line + 79)
    try:
        all_lines = candidate.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError as error:
        raise SnippetInvalidError(f"Unable to read file: {error}") from error
    sliced = all_lines[start_line - 1 : clamped_end]
    actual_end = start_line + len(sliced) - 1 if sliced else start_line
    return {
        "file": file_path,
        "start_line": start_line,
        "end_line": actual_end,
        "total_lines": len(all_lines),
        "lines": sliced,
    }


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
