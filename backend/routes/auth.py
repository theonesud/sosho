import hashlib
import hmac
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Cookie, Depends, Header, HTTPException, Request
from fastapi.params import Depends as DependsParam

from backend.routes.settings import ApiSettings

SESSION_COOKIE = "sosho_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def session_value(token: str) -> str:
    return hmac.new(token.encode(), b"sosho-session-v1", hashlib.sha256).hexdigest()


def bearer_valid(authorization: str | None, token: str) -> bool:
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
    settings: ApiSettings = request.app.state.settings
    token = settings.api_token.get_secret_value()
    if bearer_valid(authorization, token):
        return
    if not _cookie_valid(sosho_session, token):
        raise HTTPException(status_code=401, detail="a valid bearer token is required")
    if request.method not in SAFE_METHODS and _source_origin(request) not in settings.origins():
        raise HTTPException(status_code=403, detail="an allowed origin is required")


AUTH: list[DependsParam] = [Depends(require_token)]
