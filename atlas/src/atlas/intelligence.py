import shutil
import sys
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest import shell


def why_lines(con: duckdb.DuckDBPyConnection, target: str, limit: int = 15) -> list[str]:
    clean = target.split(":", 1)[0]
    notes = con.execute(
        "SELECT id, target, summary, constraints, source_ref, target_hash, current_hash"
        " FROM intent_notes"
        " WHERE target = ? OR ? LIKE target || '/%' OR target LIKE ? || '/%'"
        " ORDER BY target, id LIMIT ?",
        [clean, clean, clean, limit],
    ).fetchall()
    partners = con.execute(
        "SELECT CASE WHEN file_a = ? THEN file_b ELSE file_a END AS partner,"
        " shared_commits, round(coupling_score, 2)"
        " FROM git_cochange WHERE file_a = ? OR file_b = ?"
        " ORDER BY coupling_score DESC, shared_commits DESC LIMIT ?",
        [clean, clean, clean, limit],
    ).fetchall()
    out = ["== Intent notes =="]
    for nid, tgt, summary, constraints, ref, saved, cur in notes:
        stale = " [STALE]" if cur == "" or (saved and saved != cur) else ""
        out.append(f"{nid}{stale} ({tgt}, {ref}): {summary}")
        if constraints:
            out.append(f"  constraints: {constraints}")
    if not notes:
        out.append("none")
    out.append("== Co-change partners ==")
    for partner, shared, score in partners:
        out.append(f"{partner} shared={shared} score={score}")
    if not partners:
        out.append("none")
    return out


def context_footer(con: duckdb.DuckDBPyConnection, scope: list[str], limit: int = 5) -> list[str]:
    if not scope:
        return []
    notes = con.execute(
        "SELECT id, target, summary, target_hash, current_hash FROM intent_notes"
        " WHERE list_bool_or(list_transform(?::VARCHAR[],"
        " lambda s: target = s OR starts_with(target, s || '/') OR starts_with(s, target || '/')))"
        " ORDER BY target, id LIMIT ?",
        [scope, limit],
    ).fetchall()
    hidden = con.execute(
        "SELECT file_a, file_b, round(coupling_score, 2) FROM v_hidden_coupling"
        " WHERE list_bool_or(list_transform(?::VARCHAR[],"
        " lambda s: file_a = s OR starts_with(file_a, s || '/')"
        " OR file_b = s OR starts_with(file_b, s || '/')))"
        " ORDER BY coupling_score DESC, file_a LIMIT ?",
        [scope, limit],
    ).fetchall()
    if not notes and not hidden:
        return []
    lines: list[str] = []
    for nid, tgt, summary, saved, cur in notes:
        stale = " [STALE]" if cur == "" or (saved and saved != cur) else ""
        lines.append(f"intent {nid}{stale} ({tgt}): {summary}")
    for file_a, file_b, score in hidden:
        lines.append(f"hidden_coupling {file_a} <-> {file_b} score={score}")
    return ["== Context & Warnings ==", *lines[:limit]]


def hotspots_lines(con: duckdb.DuckDBPyConnection, limit: int = 15) -> list[str]:
    rows = con.execute(
        "SELECT path, commits, fan_in, fan_out, violations, cov_hits, round(score, 1)"
        " FROM v_untested_hotspots ORDER BY score DESC, path LIMIT ?",
        [limit],
    ).fetchall()
    out = [f"== Untested hotspots ({len(rows)}) =="]
    for path, commits, fan_in, fan_out, violations, cov_hits, score in rows:
        out.append(
            f"{path} score={score} commits={commits} deg={fan_in + fan_out}"
            f" lint={violations} cov={cov_hits}"
        )
    return out


def affected_tests(
    con: duckdb.DuckDBPyConnection, root: Path, base: str = "HEAD"
) -> tuple[list[str], list[str]]:
    diff = shell.run_result(["git", "diff", "--name-only", base], root)
    untracked = shell.run_result(["git", "ls-files", "-o", "--exclude-standard"], root)
    changed = sorted(
        {
            line.strip()
            for line in (diff.stdout + "\n" + untracked.stdout).splitlines()
            if line.strip()
        }
    )
    if not changed:
        return [], []
    importers = con.execute(
        "WITH RECURSIVE imp(file, depth) AS ("
        " SELECT unnest(?::VARCHAR[]), 0"
        " UNION"
        " SELECT e.src, i.depth + 1 FROM imp i"
        " JOIN module_edges e ON e.dst = i.file"
        " WHERE NOT e.external AND i.depth < 3"
        "),"
        " http_fe AS ("
        " SELECT DISTINCT f.file FROM api_edges b"
        " JOIN api_edges f ON f.side = 'frontend' AND f.path_norm = b.path_norm"
        " WHERE b.side = 'backend' AND b.file IN (SELECT file FROM imp)"
        "),"
        " fe_imp(file, depth) AS ("
        " SELECT file, 0 FROM http_fe"
        " UNION"
        " SELECT e.src, f.depth + 1 FROM fe_imp f"
        " JOIN module_edges e ON e.dst = f.file"
        " WHERE NOT e.external AND f.depth < 2"
        ")"
        " SELECT DISTINCT file FROM imp UNION SELECT DISTINCT file FROM fe_imp",
        [changed],
    ).fetchall()
    impacted = sorted(set(changed) | {str(r[0]) for r in importers})
    rows = con.execute(
        "SELECT DISTINCT lang, test_id FROM test_coverage"
        " WHERE list_contains(?::VARCHAR[], file) ORDER BY 1, 2",
        [impacted],
    ).fetchall()
    py_tests = [str(tid) for lang, tid in rows if lang == "py"]
    ts_tests = [str(tid) for lang, tid in rows if lang == "ts"]
    return py_tests, ts_tests


def run_affected(
    repo: Path, config: Config, py_tests: list[str], ts_tests: list[str]
) -> tuple[int, str, str]:
    out: list[str] = []
    err: list[str] = []
    rc = 0
    if py_tests:
        res = shell.run_result([sys.executable, "-m", "pytest", *py_tests], repo)
        out.append(res.stdout)
        err.append(res.stderr)
        if res.returncode != 0:
            rc = res.returncode
    if ts_tests and shutil.which("pnpm"):
        explicit = [t for t in ts_tests if t != "<vitest>"]
        for project in config.ts_projects:
            if not (repo / project / "package.json").is_file():
                continue
            scoped = [t for t in explicit if t.startswith(f"{project}/")]
            args = ["pnpm", "--dir", project, "exec", "vitest", "run", *scoped]
            res = shell.run_result(args, repo)
            out.append(res.stdout)
            err.append(res.stderr)
            if res.returncode != 0:
                rc = res.returncode
    return rc, "".join(out), "".join(err)
