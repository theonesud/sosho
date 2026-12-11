from itertools import combinations
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, walk_files
from atlas.ingest.shell import run_result

MAX_COMMIT_FILES = 30
MIN_SHARED = 2
SINCE = "12 months ago"
MARKER = "---COMMIT---"


def parse_commits(log_output: str, known: set[str]) -> list[list[str]]:
    commits: list[list[str]] = []
    for block in log_output.split(MARKER):
        files = sorted({line.strip() for line in block.splitlines() if line.strip()} & known)
        if 0 < len(files) <= MAX_COMMIT_FILES:
            commits.append(files)
    return commits


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    res = run_result(
        ["git", "log", f"--since={SINCE}", "--name-only", f"--pretty=format:{MARKER}"],
        root,
    )
    if res.returncode != 0:
        return 0
    known = set(walk_files(root, config))
    commits = parse_commits(res.stdout, known)
    churn: dict[str, int] = {}
    pairs: dict[tuple[str, str], int] = {}
    for files in commits:
        for file in files:
            churn[file] = churn.get(file, 0) + 1
        for a, b in combinations(files, 2):
            pairs[(a, b)] = pairs.get((a, b), 0) + 1
    churn_rows = [(file, count) for file, count in sorted(churn.items())]
    cochange_rows = [
        (a, b, shared, shared / min(churn[a], churn[b]))
        for (a, b), shared in sorted(pairs.items())
        if shared >= MIN_SHARED
    ]
    copy_rows(con, "file_churn", churn_rows)
    copy_rows(con, "git_cochange", cochange_rows)
    return len(cochange_rows)
