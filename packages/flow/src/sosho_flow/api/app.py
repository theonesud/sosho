import json
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from starlette.types import ASGIApp, Receive, Scope, Send

from sosho_flow.api import catalog, hooks, human, library, runs, workflows
from sosho_flow.api.auth import AUTH
from sosho_flow.api.errors import envelope, install_error_handlers
from sosho_flow.api.launch import launch, shutdown
from sosho_flow.api.ui import ApiPrefixMiddleware, install_ui
from sosho_flow.service import Service


class Health(BaseModel):
    status: str
    app_version: str


class BodyLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self._app = app
        self._max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and _declared_length(scope) > self._max_bytes:
            body = json.dumps(
                envelope("payload_too_large", "request body exceeds the limit")
            ).encode()
            headers = [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ]
            await send({"type": "http.response.start", "status": 413, "headers": headers})
            await send({"type": "http.response.body", "body": body})
            return
        await self._app(scope, receive, send)


def _declared_length(scope: Scope) -> int:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return 0
    return 0


def create_app(active: Service) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        del app
        await launch(active)
        try:
            yield
        finally:
            await shutdown(active)

    app = FastAPI(title="Sosho flow", lifespan=lifespan)
    app.add_middleware(BodyLimitMiddleware, max_bytes=active.settings.max_body_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=active.settings.origins(),
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID"],
    )
    app.add_middleware(ApiPrefixMiddleware)
    install_error_handlers(app)

    @app.get("/health")
    async def health() -> Health:
        return Health(status="ok", app_version=active.settings.app_version)

    for router in (
        workflows.router,
        catalog.router,
        library.router,
        runs.router,
        human.router,
        hooks.router,
    ):
        app.include_router(router, dependencies=AUTH)
    install_ui(app, active.settings)
    return app
