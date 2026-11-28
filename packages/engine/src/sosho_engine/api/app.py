import asyncio
import hashlib
import hmac
import re
import time
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Annotated

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.params import Depends as DependsParam
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sosho_engine import lifecycle, runtime
from sosho_engine.api import routes
from sosho_engine.api.triggers import reconcile_triggers
from sosho_engine.errors import (
    ConflictError,
    EngineError,
    NotFoundError,
    PolicyError,
    RateLimitError,
    RunLimitError,
    VersionConflictError,
)
from sosho_engine.host.worker import WorkerHealth, worker_health
from sosho_engine.runtime import Runtime
from sosho_engine.settings import Settings
from sosho_engine.spec.validation import SpecInvalidError

SESSION_COOKIE = "sosho_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
LOOPBACK_URL = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(/|$)")


def session_value(token: str) -> str:
    return hmac.new(token.encode(), b"sosho-session-v1", hashlib.sha256).hexdigest()


def _bearer_valid(authorization: str | None, token: str) -> bool:
    scheme, _, supplied = (authorization or "").partition(" ")
    return scheme == "Bearer" and hmac.compare_digest(supplied.encode(), token.encode())


def _cookie_valid(cookie: str | None, token: str) -> bool:
    expected = session_value(token)
    return cookie is not None and hmac.compare_digest(cookie.encode(), expected.encode())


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
    if request.method not in SAFE_METHODS:
        source = request.headers.get("origin") or request.headers.get("referer") or ""
        if not LOOPBACK_URL.match(source):
            raise HTTPException(status_code=403, detail="a loopback origin is required")


AUTH: list[DependsParam] = [Depends(require_token)]


def _handler(status: int) -> Callable[[Request, Exception], Awaitable[JSONResponse]]:
    async def handle(request: Request, error: Exception) -> JSONResponse:
        del request
        return JSONResponse({"error": str(error)}, status_code=status)

    return handle


async def _invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    if not isinstance(error, SpecInvalidError):
        return JSONResponse({"error": str(error)}, status_code=500)
    issues = [asdict(issue) for issue in error.issues]
    return JSONResponse({"error": "the workflow is not valid", "issues": issues}, status_code=422)


async def _version_conflict(request: Request, error: Exception) -> JSONResponse:
    del request
    if not isinstance(error, VersionConflictError):
        return JSONResponse({"error": str(error)}, status_code=500)
    body = {"error": str(error), "current_version": error.current_version}
    return JSONResponse(body, status_code=409)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(NotFoundError, _handler(404))
    app.add_exception_handler(ConflictError, _handler(409))
    app.add_exception_handler(VersionConflictError, _version_conflict)
    app.add_exception_handler(RunLimitError, _handler(409))
    app.add_exception_handler(PolicyError, _handler(403))
    app.add_exception_handler(RateLimitError, _handler(429))
    app.add_exception_handler(EngineError, _handler(400))
    app.add_exception_handler(SpecInvalidError, _invalid)


PAYLOAD_TOO_LARGE = 413
TOO_LARGE_BODY = b'{"error":"request body exceeds the limit"}'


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


def install_ui(app: FastAPI, settings: Settings) -> None:
    dist = settings.web_dist
    index = dist / "index.html"
    token = settings.api_token.get_secret_value()
    trusted = set(settings.session_client_hosts)

    async def page(request: Request) -> Response:
        if not index.is_file():
            return PlainTextResponse("the web app is not built", status_code=404)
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

    for path in UI_PATHS:
        app.add_api_route(path, page, methods=["GET"], include_in_schema=False)
    if Path(dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")


LOOPBACK_ORIGINS = r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$"


class Health(BaseModel):
    status: str
    app_version: str
    worker: WorkerHealth


def create_app(active: Runtime) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        del app
        await lifecycle.launch(active, lifecycle.engine_queues())
        await reconcile_triggers()
        try:
            yield
        finally:
            await lifecycle.shutdown(active)

    app = FastAPI(title="Sosho engine", lifespan=lifespan)
    app.add_middleware(BodyLimitMiddleware, max_bytes=active.settings.max_body_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=LOOPBACK_ORIGINS,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID", "X-Sosho-Token"],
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
