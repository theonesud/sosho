import hashlib
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PACKAGE_DIR.parents[3]
LOOPBACK_HOST = "127.0.0.1"
LOOPBACK_NAMES = (LOOPBACK_HOST, "localhost", "[::1]")
WEB_DEV_PORT = 5173
FLOW_EXECUTOR = "flow-api"
HOST_QUEUE = "flow_host"


def source_version() -> str:
    digest = hashlib.sha256()
    for path in sorted(PACKAGE_DIR.rglob("*.py")):
        digest.update(path.relative_to(PACKAGE_DIR).as_posix().encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()[:16]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SOSHO_FLOW_", extra="ignore", frozen=True, env_ignore_empty=True
    )

    db_url: str = "sqlite:///.pi/run/flow/flow.sqlite"
    api_token: SecretStr = Field(default=SecretStr(""), min_length=16, validate_default=True)
    app_version: str = Field(default_factory=source_version, min_length=1)
    executor_id: str = FLOW_EXECUTOR
    host: str = LOOPBACK_HOST
    port: int = 3100
    max_body_bytes: int = 1_048_576
    host_queue_concurrency: int = Field(default=8, ge=1)
    allowed_origins: list[str] | None = None
    models_file: Path = REPO_ROOT / "models.yaml"
    skills_dir: Path = REPO_ROOT / ".agents" / "skills"
    prompts_dir: Path = PACKAGE_DIR.parents[1] / "prompts"

    def origins(self) -> list[str]:
        if self.allowed_origins is not None:
            return self.allowed_origins
        return [
            f"http://{name}:{port}" for name in LOOPBACK_NAMES for port in (self.port, WEB_DEV_PORT)
        ]

    def sqlite_path(self) -> Path | None:
        prefix = "sqlite:///"
        if self.db_url.startswith(prefix):
            return Path(self.db_url.removeprefix(prefix))
        return None
