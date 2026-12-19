import shutil
import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from backend.runtime.atlas_host import AtlasHostSettings, create_atlas_host_app

TOKEN = "s" * 24
HEADERS = {"X-Sosho-Atlas-Token": TOKEN}


def host_client(data_dir: Path) -> TestClient:
    settings = AtlasHostSettings.model_validate(
        {"SOSHO_ATLAS_SERVICE_TOKEN": TOKEN, "data_dir": data_dir}
    )
    return TestClient(create_atlas_host_app(settings), headers=HEADERS)


def git(cwd: Path, *args: str) -> str:
    git_bin = shutil.which("git")
    assert git_bin is not None
    return subprocess.run(  # noqa: S603
        [git_bin, *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout.strip()


def init_repo(folder: Path) -> str:
    folder.mkdir(parents=True, exist_ok=True)
    git(folder, "init")
    git(folder, "config", "user.name", "Test User")
    git(folder, "config", "user.email", "test@example.com")
    (folder / "app.py").write_text("x = 1\n", encoding="utf-8")
    git(folder, "add", "app.py")
    git(folder, "commit", "-m", "initial commit")
    return git(folder, "rev-parse", "HEAD")
