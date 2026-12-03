import hmac
from typing import Annotated

from fastapi import Depends, Header, HTTPException
from fastapi.params import Depends as DependsParam

from sosho_flow import service


def bearer_valid(authorization: str | None, token: str) -> bool:
    scheme, _, supplied = (authorization or "").partition(" ")
    return scheme == "Bearer" and hmac.compare_digest(supplied.encode(), token.encode())


async def require_token(authorization: Annotated[str | None, Header()] = None) -> None:
    token = service.current().settings.api_token.get_secret_value()
    if not bearer_valid(authorization, token):
        raise HTTPException(status_code=401, detail="a valid bearer token is required")


AUTH: list[DependsParam] = [Depends(require_token)]
