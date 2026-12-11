import importlib
import json
import sys
from pathlib import Path

from atlas.config import Config
from atlas.ingest import shell

OPENAPI_TS = Path(__file__).resolve().parents[2] / "node_modules" / ".bin" / "openapi-ts"
TSC = Path(__file__).resolve().parents[2] / "node_modules" / ".bin" / "tsc"
EXPORT_SCRIPT = (
    "import importlib, json, sys; "
    "m, a = sys.argv[1].split(':', 1); "
    "app = getattr(importlib.import_module(m), a); "
    "print(json.dumps(app.openapi(), indent=2))"
)


class SyncError(Exception):
    pass


def python_for(root: Path, py_projects: tuple[str, ...]) -> str:
    for project in py_projects:
        candidate = root / project / ".venv" / "bin" / "python"
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def export_openapi(
    root: Path, app_spec: str, out_json: Path, py_projects: tuple[str, ...] = ()
) -> None:
    if ":" not in app_spec:
        raise SyncError(f"invalid openapi_app {app_spec!r}, expected module:attr")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    interpreter = python_for(root, py_projects)
    res = shell.run_result(
        [interpreter, "-c", EXPORT_SCRIPT, app_spec],
        root,
        env={"PYTHONPATH": str(root)},
    )
    if res.returncode != 0:
        detail = res.stderr.strip() or res.stdout.strip() or f"exit {res.returncode}"
        raise SyncError(f"openapi export failed: {detail}")
    try:
        json.loads(res.stdout)
    except json.JSONDecodeError as error:
        raise SyncError(f"openapi export returned invalid JSON: {error}") from error
    out_json.write_text(res.stdout, encoding="utf-8")


def generate_client(root: Path, spec_json: Path, out_dir: Path) -> None:
    if not OPENAPI_TS.is_file():
        raise SyncError("openapi-ts not found. Run: pnpm --dir atlas install")
    out_dir.mkdir(parents=True, exist_ok=True)
    res = shell.run_result([str(OPENAPI_TS), "-i", str(spec_json), "-o", str(out_dir)], root)
    if res.returncode != 0:
        detail = res.stderr.strip() or res.stdout.strip() or f"exit {res.returncode}"
        raise SyncError(f"openapi-ts failed: {detail}")


def typecheck_frontend(root: Path, ts_projects: tuple[str, ...]) -> tuple[bool, list[str]]:
    if not TSC.is_file():
        raise SyncError("tsc not found. Run: pnpm --dir atlas install")
    all_ok = True
    lines: list[str] = []
    for project in ts_projects:
        tsconfig = root / project / "tsconfig.json"
        if not tsconfig.is_file():
            continue
        res = shell.run_result([str(TSC), "-p", str(tsconfig), "--noEmit"], root)
        if res.returncode != 0:
            all_ok = False
        output = (res.stdout + "\n" + res.stderr).strip()
        if output:
            lines.extend(output.splitlines())
    return all_ok, lines


def sync_contracts(root: Path, data: Path, config: Config) -> tuple[bool, list[str]]:
    if not config.openapi_app or not config.openapi_out:
        raise SyncError("set openapi_app and openapi_out in atlas.toml first")
    spec_json = data / "openapi.json"
    export_openapi(root, config.openapi_app, spec_json, config.py_projects)
    generate_client(root, spec_json, root / config.openapi_out)
    return typecheck_frontend(root, config.ts_projects)


_ = importlib
