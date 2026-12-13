import asyncio
import re

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as HttpError

from backend.routes.auth import SESSION_COOKIE, session_value
from backend.routes.errors import http_error
from backend.routes.settings import ApiSettings

UI_PATHS = ["/", "/workflow/w/{page:path}", "/atlas", "/atlas/{page:path}"]
NOT_API = re.compile(
    r"/(api|assets|health)(?:/|$)"
    r"|/atlas/(snapshot|snippet)(?:/|$)"
    r"|/workflow/(catalog|check|hooks|human|library|runs|workflows)(?:/|$)"
)


def _wants_page(request: Request) -> bool:
    if request.method != "GET" or NOT_API.match(request.url.path):
        return False
    return "text/html" in request.headers.get("accept", "")


def install_ui(app: FastAPI, settings: ApiSettings) -> None:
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
