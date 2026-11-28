import os
import stat
import subprocess
from pathlib import Path

import pytest

LAUNCHER = Path(__file__).resolve().parents[3] / "bin" / "pi-launcher.sh"
ENV_FILE = ".env"
ENGINE_SECRETS = {
    "SOSHO_ENGINE_API_TOKEN": "fake-engine-token",
    "SOSHO_ENGINE_DB_URL": "postgresql://u:p@h/db",
    "SOSHO_PG_PASSWORD": "fake-pg-password",
    "SOSHO_POSTGRES_PORT": "5432",
    "DATABASE_URL": "postgresql://u:p@h/db",
    "PHOENIX_SQL_DATABASE_URL": "postgresql://u:p@h/phoenix",
}
FIXTURE_LINES = [
    *(f"{key}={value}" for key, value in ENGINE_SECRETS.items()),
    "LITELLM_MASTER_KEY=fixture-litellm-key",
    "KEEP_ME=kept",
]


def _script(path: Path, body: str) -> None:
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


def _setup(tmp_path: Path) -> tuple[Path, dict[str, str]]:
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / ENV_FILE).write_text("\n".join(FIXTURE_LINES) + "\n")
    bin_dir = tmp_path / "fakebin"
    bin_dir.mkdir()
    env = {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "HOME": str(tmp_path),
        "SOSHO_ROOT": str(tmp_path),
        "SOSHO_PI_STATE": "root",
        "PI_SKIP_WARMUP": "1",
        "OUT": str(tmp_path / "out.txt"),
    }
    return workspace, env


def _launch(workspace: Path, env: dict[str, str]) -> str:
    done = subprocess.run(  # noqa: S603
        [str(LAUNCHER), "-p", "x"],
        cwd=workspace,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return Path(env["OUT"]).read_text()


def _assert_clean(text: str) -> None:
    for key, value in ENGINE_SECRETS.items():
        assert f"{key}=" not in text
        assert value not in text
    assert "LITELLM_MASTER_KEY=fixture-litellm-key" in text
    assert "KEEP_ME=kept" in text


def test_launcher_raw_mode_does_not_load_engine_secrets_from_the_env_file(
    tmp_path: Path,
) -> None:
    workspace, env = _setup(tmp_path)
    _script(tmp_path / "fakebin" / "pi", 'env > "$OUT"')
    env["PI_MODE"] = "raw"
    _assert_clean(_launch(workspace, env))


def test_launcher_container_mode_passes_a_filtered_env_file(tmp_path: Path) -> None:
    workspace, env = _setup(tmp_path)
    _script(
        tmp_path / "fakebin" / "docker",
        'if [ "$1" = run ]; then\n'
        '  while [ "$#" -gt 0 ]; do\n'
        '    if [ "$1" = --env-file ]; then cat "$2" > "$OUT"; fi\n'
        "    shift\n"
        "  done\n"
        "fi",
    )
    _assert_clean(_launch(workspace, env))


@pytest.mark.parametrize("mode", ["raw", "container"])
def test_launcher_runs_without_an_env_file(tmp_path: Path, mode: str) -> None:
    workspace, env = _setup(tmp_path)
    (workspace / ENV_FILE).unlink()
    _script(tmp_path / "fakebin" / "pi", 'echo ok > "$OUT"')
    _script(tmp_path / "fakebin" / "docker", 'echo "$@" > "$OUT"')
    env["PI_MODE"] = mode
    assert "--env-file" not in _launch(workspace, env)
