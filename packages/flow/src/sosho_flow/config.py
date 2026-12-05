from importlib.metadata import version
from pathlib import Path

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PACKAGE_DIR.parents[3]
LOOPBACK_HOST = "127.0.0.1"
LOOPBACK_NAMES = (LOOPBACK_HOST, "localhost", "[::1]")
WEB_DEV_PORT = 5173
FLOW_EXECUTOR = "flow-api"
HOST_QUEUE = "flow_host"
TICK_QUEUE = "flow_ticks"


def package_version() -> str:
    return version("sosho-flow")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SOSHO_ENGINE_",
        populate_by_name=True,
        extra="ignore",
        frozen=True,
        env_ignore_empty=True,
    )

    db_url: str = "sqlite:///.pi/run/flow/flow.sqlite"
    api_token: SecretStr = Field(
        default=SecretStr(""),
        min_length=16,
        validate_default=True,
        validation_alias=AliasChoices("SOSHO_ENGINE_API_TOKEN"),
    )
    app_version: str = Field(default_factory=package_version, min_length=1)
    executor_id: str = FLOW_EXECUTOR
    host: str = LOOPBACK_HOST
    port: int = Field(default=3000, validation_alias=AliasChoices("SOSHO_ENGINE_PORT"))
    max_body_bytes: int = 1_048_576
    poll_seconds: float = Field(
        default=1.0, ge=0.001, validation_alias=AliasChoices("SOSHO_FLOW_POLL_SECONDS")
    )
    host_queue_concurrency: int = Field(
        default=8, ge=1, validation_alias=AliasChoices("SOSHO_FLOW_HOST_QUEUE_CONCURRENCY")
    )
    allowed_origins: list[str] | None = None
    models_file: Path = Field(
        default=REPO_ROOT / "models.yaml", validation_alias=AliasChoices("SOSHO_FLOW_MODELS_FILE")
    )
    skills_dir: Path = REPO_ROOT / ".agents" / "skills"
    runs_dir: Path = Field(default_factory=lambda: Path.home() / ".sosho" / "runs")
    prompts_dir: Path = Field(
        default=PACKAGE_DIR.parents[1] / "prompts",
        validation_alias=AliasChoices("SOSHO_FLOW_PROMPTS_DIR"),
    )
    web_dist: Path = REPO_ROOT / "packages" / "flow-web" / "dist"
    session_client_hosts: list[str] = [LOOPBACK_HOST, "::1", "localhost"]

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
