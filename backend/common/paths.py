import tomllib
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
LOOPBACK_HOST = "127.0.0.1"


def package_version() -> str:
    pyproject = tomllib.loads((BACKEND_DIR / "pyproject.toml").read_text(encoding="utf-8"))
    return str(pyproject["project"]["version"])


WORKFLOW_PACKAGE_DIR = BACKEND_DIR / "packages" / "workflow"
