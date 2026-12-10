import shutil
from pathlib import Path

from atlas.ingest.shell import run

FIXTURE = Path(__file__).parent / "fixtures" / "repo"


def copy_repo(tmp_path: Path) -> Path:
    repo = tmp_path / "repo"
    shutil.copytree(FIXTURE, repo)
    run(["git", "init", "-q"], repo)
    return repo
