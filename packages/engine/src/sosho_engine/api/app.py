import asyncio
import hashlib
import hmac
import re
import time
from collections.abc import AsyncGenerator
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.params import Depends as DependsParam
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.exceptions import HTTPException as HttpError
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sosho_engine import lifecycle, runtime
from sosho_engine.api import routes
from sosho_engine.api.errors import (
    PAYLOAD_TOO_LARGE,
    envelope_bytes,
    http_error,
    install_error_handlers,
)
from sosho_engine.api.triggers import reconcile_triggers
from sosho_engine.host.worker import WorkerHealth, worker_health
from sosho_engine.runtime import Runtime
from sosho_engine.settings import Settings

SESSION_COOKIE = "sosho_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def session_value(token: str) -> str:
    return hmac.new(token.encode(), b"sosho-session-v1", hashlib.sha256).hexdigest()


def _bearer_valid(authorization: str | None, token: str) -> bool:
    scheme, _, supplied = (authorization or "").partition(" ")
    return scheme == "Bearer" and hmac.compare_digest(supplied.encode(), token.encode())


def _cookie_valid(cookie: str | None, token: str) -> bool:
    expected = session_value(token)
    return cookie is not None and hmac.compare_digest(cookie.encode(), expected.encode())


def _source_origin(request: Request) -> str:
    origin = request.headers.get("origin")
    if origin:
        return origin
    parts = urlsplit(request.headers.get("referer", ""))
    return f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else ""


async def require_token(
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
    sosho_session: Annotated[str | None, Cookie()] = None,
) -> None:
    token = runtime.current().settings.api_token.get_secret_value()
    if _bearer_valid(authorization, token):
        return
    if not _cookie_valid(sosho_session, token):
        raise HTTPException(status_code=401, detail="a valid bearer token is required")
    allowed = runtime.current().settings.origins()
    if request.method not in SAFE_METHODS and _source_origin(request) not in allowed:
        raise HTTPException(status_code=403, detail="an allowed origin is required")


AUTH: list[DependsParam] = [Depends(require_token)]


TOO_LARGE_BODY = envelope_bytes("payload_too_large", "request body exceeds the limit")


class BodyTooLargeError(Exception):
    pass


@dataclass
class _Overflow:
    overflowed: bool = False


class BodyLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self._app = app
        self._max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        if _declared_length(scope) > self._max_bytes:
            await _send_too_large(send)
            return
        state = _Overflow()
        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self._max_bytes:
                    state.overflowed = True
                    raise BodyTooLargeError
            return message

        async def guarded_send(message: Message) -> None:
            if not state.overflowed:
                await send(message)

        try:
            await self._app(scope, limited_receive, guarded_send)
        except BodyTooLargeError:
            state.overflowed = True
        if state.overflowed:
            await _send_too_large(send)


def _declared_length(scope: Scope) -> int:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return 0
    return 0


async def _send_too_large(send: Send) -> None:
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(TOO_LARGE_BODY)).encode()),
    ]
    await send({"type": "http.response.start", "status": PAYLOAD_TOO_LARGE, "headers": headers})
    await send({"type": "http.response.body", "body": TOO_LARGE_BODY})


UI_PATHS = ["/", "/w/{page:path}"]
NOT_API = re.compile(r"/(nodes|workflows|validate|runs|schedules|webhooks|health|assets)(?:/|$)")


def _wants_page(request: Request) -> bool:
    if request.method != "GET" or NOT_API.match(request.url.path):
        return False
    return "text/html" in request.headers.get("accept", "")


def install_ui(app: FastAPI, settings: Settings) -> None:
    dist = settings.web_dist
    index = dist / "index.html"
    token = settings.api_token.get_secret_value()
    trusted = set(settings.session_client_hosts)

    async def page(request: Request) -> Response:
        if not await asyncio.to_thread(index.is_file):
            raise HTTPException(status_code=404, detail="the web app is not built")
        response = FileResponse(index)
        if request.client is not None and request.client.host in trusted:
            response.set_cookie(
                SESSION_COOKIE,
                session_value(token),
                httponly=True,
                samesite="strict",
                secure=False,
                path="/",
            )
        return response

    async def unknown(request: Request, error: Exception) -> Response:
        missing = isinstance(error, HttpError) and error.status_code == 404
        if missing and _wants_page(request) and await asyncio.to_thread(index.is_file):
            return await page(request)
        return await http_error(request, error)

    app.add_exception_handler(HttpError, unknown)
    for path in UI_PATHS:
        app.add_api_route(path, page, methods=["GET"], include_in_schema=False)
    if Path(dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")


class Health(BaseModel):
    status: str
    app_version: str
    worker: WorkerHealth


def create_app(active: Runtime) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        del app
        async with AsyncExitStack() as stack:
            await lifecycle.launch(active, lifecycle.engine_queues())
            stack.push_async_callback(lifecycle.shutdown, active)
            await reconcile_triggers()
            yield

    app = FastAPI(title="Sosho engine", lifespan=lifespan)
    app.add_middleware(BodyLimitMiddleware, max_bytes=active.settings.max_body_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=active.settings.origins(),
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID"],
    )
    install_error_handlers(app)

    @app.get("/health")
    async def health() -> Health:
        beats = await asyncio.to_thread(active.store.workers)
        settings = active.settings
        worker = worker_health(
            beats, settings.app_version, time.time_ns() // 10**6, settings.worker_alive_seconds
        )
        return Health(status="ok", app_version=settings.app_version, worker=worker)

    for router in (routes.workflows_router, routes.runs_router, routes.triggers_router):
        app.include_router(router, dependencies=AUTH)
    app.include_router(routes.webhook_router)
    install_ui(app, active.settings)
    return app
