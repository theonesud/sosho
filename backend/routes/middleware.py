import json

from starlette.types import ASGIApp, Receive, Scope, Send

from backend.routes.errors import envelope

API_PREFIX = "/api"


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
