from pathlib import Path
from urllib.parse import quote

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.common.paths import LOOPBACK_HOST, REPO_ROOT, WORKFLOW_PACKAGE_DIR, package_version

HOST_EXECUTOR = "workflow-worker"
DATABASE = "sosho_workflow"


class HostSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SOSHO_ENGINE_",
        extra="ignore",
        frozen=True,
        env_ignore_empty=True,
        populate_by_name=True,
    )

    db_url: str = "sqlite:///.pi/run/workflow/workflow.sqlite"
    app_version: str = Field(default_factory=package_version, min_length=1)
    executor_id: str = HOST_EXECUTOR
    api_url: str | None = Field(
        default=None, validation_alias=AliasChoices("SOSHO_WORKFLOW_API_URL")
    )
    api_port: int = Field(default=3000, validation_alias=AliasChoices("SOSHO_ENGINE_PORT"))
    repo_root: Path = REPO_ROOT
    models_file: Path = Field(
        default=REPO_ROOT / "models.yaml",
        validation_alias=AliasChoices("SOSHO_WORKFLOW_MODELS_FILE"),
    )
    skills_dir: Path = REPO_ROOT / ".agents" / "skills"
    runs_dir: Path = Field(default_factory=lambda: Path.home() / ".sosho" / "runs")
    prompts_dir: Path = WORKFLOW_PACKAGE_DIR / "prompts"
    pi_command: str | None = None
    pi_line_cap_bytes: int = Field(default=20_971_520, ge=1024)
    pi_extensions: list[str] = ["guard", "phoenix", "flow"]
    direct_timeout_seconds: float = Field(
        default=120.0,
        gt=0.0,
        validation_alias=AliasChoices("SOSHO_WORKFLOW_DIRECT_TIMEOUT_SECONDS"),
    )
    poll_seconds: float = Field(
        default=1.0, ge=0.001, validation_alias=AliasChoices("SOSHO_WORKFLOW_POLL_SECONDS")
    )
    host_queue_concurrency: int = Field(
        default=8, ge=1, validation_alias=AliasChoices("SOSHO_WORKFLOW_HOST_QUEUE_CONCURRENCY")
    )
    code_image: str = Field(
        default="sosho-workflow-code:latest",
        validation_alias=AliasChoices("SOSHO_WORKFLOW_CODE_IMAGE"),
    )
    text_interval_seconds: float = Field(
        default=1.0, ge=0.0, validation_alias=AliasChoices("SOSHO_WORKFLOW_TEXT_INTERVAL_SECONDS")
    )
    litellm_base_url: str = f"http://{LOOPBACK_HOST}:4000/v1"
    litellm_api_key: SecretStr | None = Field(
        default=None, validation_alias=AliasChoices("LITELLM_MASTER_KEY")
    )
    pg_user: str = Field(default="postgres", validation_alias=AliasChoices("SOSHO_PG_USER"))
    pg_password: SecretStr | None = Field(
        default=None, validation_alias=AliasChoices("SOSHO_PG_PASSWORD")
    )
    pg_port: int = Field(default=5432, validation_alias=AliasChoices("SOSHO_POSTGRES_PORT"))

    def api_base(self) -> str:
        return self.api_url or f"http://{LOOPBACK_HOST}:{self.api_port}"

    def pi_path(self) -> str:
        return self.pi_command or str(self.repo_root / "bin" / "pi-launcher.sh")

    def extension_paths(self) -> list[Path]:
        root = self.repo_root / ".pi" / "extensions"
        return [root / name / "src" / "index.ts" for name in self.pi_extensions]

    def sqlite_path(self) -> Path | None:
        prefix = "sqlite:///"
        if self.db_url.startswith(prefix):
            return Path(self.db_url.removeprefix(prefix))
        return None


def worker_settings() -> HostSettings:
    base = HostSettings()
    if "db_url" in base.model_fields_set or base.pg_password is None:
        return base
    user = quote(base.pg_user, safe="")
    password = quote(base.pg_password.get_secret_value(), safe="")
    url = f"postgresql://{user}:{password}@{LOOPBACK_HOST}:{base.pg_port}/{DATABASE}"
    return base.model_copy(update={"db_url": url})
