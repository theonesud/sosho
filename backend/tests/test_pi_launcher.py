import os
import re
import subprocess
from pathlib import Path

import pytest

from backend.stack_support import require_service
from backend.tests.conftest import LITELLM_URL, ROOT

LAUNCHER = ROOT / "bin" / "pi-launcher.sh"
VERSION = re.compile(r"^\d+\.\d+\.\d+\S*$")
STAMP = ".pi/.cache/.last_ext_update"
FRESH_STAMP = "9999999999"
RUN_TIMEOUT = 240
SHORT_ARGS = [
    "-p",
    "--no-session",
    "--provider",
    "litellm",
    "--model",
    "local-uncensored",
    "--no-tools",
    "--no-skills",
    "--no-context-files",
    "Reply with the single word ok.",
]


def launch(
    workspace: Path,
    args: list[str],
    extra_env: dict[str, str] | None = None,
    root: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "PI_SKIP_WARMUP": "1", **(extra_env or {})}
    if root is not None:
        stamp = root / STAMP
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.write_text(FRESH_STAMP)
        env["SOSHO_ROOT"] = str(root)
    return subprocess.run(  # noqa: S603
        [str(LAUNCHER), *args],
        cwd=workspace,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=RUN_TIMEOUT,
        check=False,
    )


def launch_raw(
    workspace: Path,
    args: list[str],
    extra_env: dict[str, str] | None = None,
    root: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    return launch(workspace, ["--raw", *args], extra_env, root)


def pi_config_bytes() -> dict[str, bytes]:
    names = ("models.json", "model-roles.json", "settings.json")
    return {name: (ROOT / ".pi" / name).read_bytes() for name in names}


def make_dirs(tmp_path: Path) -> tuple[Path, Path, Path]:
    workspace = tmp_path / "ws"
    root = tmp_path / "root"
    inside = root / "sub" / "dir"
    workspace.mkdir()
    inside.mkdir(parents=True)
    return workspace, root, inside


def test_launcher_help_and_unknown_mode_start_nothing(tmp_path: Path) -> None:
    workspace, _, _ = make_dirs(tmp_path)
    helped = launch(workspace, ["--launcher-help"])
    assert helped.returncode == 0
    assert "container (default)" in helped.stdout
    assert "raw" in helped.stdout
    bad = launch(workspace, ["hello"], {"PI_MODE": "vm"})
    assert bad.returncode == 1
    assert "unknown mode 'vm'" in bad.stderr


def step_raw_inside_repo(inside: Path, root: Path) -> None:
    version = launch_raw(inside, ["--version"], root=root)
    assert version.returncode == 0, version.stderr
    assert VERSION.match(version.stdout.strip().splitlines()[-1]), version.stdout
    helped = launch_raw(inside, ["--help"], root=root)
    assert helped.returncode == 0, helped.stderr
    assert "--thinking" in helped.stdout
    assert "--launcher-help" not in helped.stdout
    assert (root / STAMP).read_text() == FRESH_STAMP
    assert not (inside / ".pi").exists()
    assert list(inside.iterdir()) == []
    assert (root / ".pi").is_dir()
    assert not (root / ".pi" / "models.json").exists()


def step_raw_outside_repo(workspace: Path) -> None:
    before = pi_config_bytes()
    result = launch_raw(workspace, ["--help"])
    assert result.returncode == 0, result.stderr
    assert "--thinking" in result.stdout
    assert "--launcher-help" not in result.stdout
    assert (workspace / ".pi" / "models.json").is_file()
    assert pi_config_bytes() == before


def step_state_override(tmp_path: Path) -> None:
    outside = tmp_path / "other-ws"
    other_root = tmp_path / "other-root"
    outside.mkdir()
    other_root.mkdir()
    before = pi_config_bytes()
    result = launch_raw(outside, ["--help"], {"SOSHO_PI_STATE": "root"}, root=other_root)
    assert result.returncode == 0, result.stderr
    assert "--thinking" in result.stdout
    assert (other_root / STAMP).read_text() == FRESH_STAMP
    assert not (outside / ".pi").exists()
    assert list(outside.iterdir()) == []
    assert (other_root / ".pi" / ".cache").is_dir()
    assert not (other_root / ".pi" / "models.json").exists()
    assert pi_config_bytes() == before


def step_container_mode(inside: Path, root: Path, workspace: Path) -> None:
    version = launch(inside, ["--version"], root=root)
    assert version.returncode == 0, version.stderr
    assert VERSION.match(version.stdout.strip().splitlines()[-1]), version.stdout
    assert (root / STAMP).read_text() == FRESH_STAMP
    assert not (inside / ".pi").exists()
    answer = launch(workspace, SHORT_ARGS)
    assert answer.returncode == 0, answer.stderr
    assert answer.stdout.strip()


def step_raw_answers(tmp_path: Path) -> None:
    answering = tmp_path / "answering"
    answering.mkdir()
    result = launch_raw(answering, SHORT_ARGS)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip()
    assert (answering / ".pi" / "models.json").is_file()


@pytest.mark.live
def test_pi_launcher_journey(tmp_path: Path) -> None:
    require_service("litellm", f"{LITELLM_URL}/health/liveliness")
    workspace, root, inside = make_dirs(tmp_path)
    step_raw_inside_repo(inside, root)
    step_raw_outside_repo(workspace)
    step_state_override(tmp_path)
    step_container_mode(inside, root, workspace)
    step_raw_answers(tmp_path)
