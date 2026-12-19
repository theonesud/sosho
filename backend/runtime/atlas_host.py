import hmac
import logging
import socket
from pathlib import Path
from typing import Annotated

import uvicorn
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.params import Depends as DependsParam
from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from backend.common.paths import LOOPBACK_HOST, REPO_ROOT
from backend.packages.atlas.service import migrate_legacy_data
from backend.routes.atlas import snapshot
from backend.routes.errors import install_error_handlers

ATLAS_PORT = 3002


class AtlasHostSettings(BaseSettings):
    model_config = SettingsConfigDict(
        populate_by_name=True, extra="ignore", frozen=True, env_ignore_empty=True
    )

    token: SecretStr = Field(
        default=SecretStr(""),
        min_length=16,
        validate_default=True,
        validation_alias=AliasChoices("SOSHO_ATLAS_SERVICE_TOKEN"),
    )
    data_dir: Path = Field(
        default_factory=lambda: Path.home() / ".local" / "share" / "sosho" / "atlas",
        validation_alias=AliasChoices("SOSHO_ATLAS_DATA_DIR"),
    )
    legacy_dir: Path = Field(
        default=REPO_ROOT / "atlas" / ".atlas",
        validation_alias=AliasChoices("SOSHO_ATLAS_LEGACY_DIR"),
    )
    bind_hosts: str = Field(
        default=LOOPBACK_HOST, validation_alias=AliasChoices("SOSHO_ATLAS_BIND_HOSTS")
    )
    port: int = Field(default=ATLAS_PORT, validation_alias=AliasChoices("SOSHO_ATLAS_PORT"))

    @property
    def hosts(self) -> list[str]:
        return [host.strip() for host in self.bind_hosts.split(",") if host.strip()]

    @property
    def atlas_data_dir(self) -> Path:
        return self.data_dir


async def require_service_token(
    request: Request,
    x_sosho_atlas_token: Annotated[str | None, Header()] = None,
) -> None:
    expected = request.app.state.settings.token.get_secret_value()
    supplied = x_sosho_atlas_token or ""
    if not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="a valid atlas service token is required")


SERVICE_AUTH: list[DependsParam] = [Depends(require_service_token)]


def create_atlas_host_app(settings: AtlasHostSettings) -> FastAPI:
    app = FastAPI(title="Sosho Atlas host service")
    app.state.settings = settings
    install_error_handlers(app)
    router = APIRouter(prefix="/atlas", dependencies=SERVICE_AUTH)
    router.include_router(snapshot.router)
    app.include_router(router)
    return app


def _bind(host: str, port: int) -> socket.socket:
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.set_inheritable(True)
    return sock


def serve() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = AtlasHostSettings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    migrate_legacy_data(settings.data_dir, settings.legacy_dir, REPO_ROOT)
    sockets = [_bind(host, settings.port) for host in settings.hosts]
    config = uvicorn.Config(create_atlas_host_app(settings), log_level="info")
    uvicorn.Server(config).run(sockets=sockets)
