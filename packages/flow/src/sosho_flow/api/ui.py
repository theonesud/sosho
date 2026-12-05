import asyncio
import re

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as HttpError
from starlette.types import ASGIApp, Receive, Scope, Send

from sosho_flow.api.auth import SESSION_COOKIE, session_value
from sosho_flow.api.errors import http_error
from sosho_flow.config import Settings

API_PREFIX = "/api"
UI_PATHS = ["/", "/w/{page:path}"]
NOT_API = re.compile(
    r"/(api|assets|catalog|check|health|hooks|human|library|runs|workflows)(?:/|$)"
)


class ApiPrefixMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"].startswith(API_PREFIX + "/"):
            scope = {
                **scope,
                "path": scope["path"][len(API_PREFIX) :],
                "raw_path": scope.get("raw_path", b"")[len(API_PREFIX) :],
            }
        await self._app(scope, receive, send)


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
    if (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")
