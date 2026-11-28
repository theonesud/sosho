import json
import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import asdict

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import JsonValue, TypeAdapter
from starlette.exceptions import HTTPException as HttpError

from sosho_engine.errors import (
    ConflictError,
    EngineError,
    NotFoundError,
    PolicyError,
    RateLimitError,
    RunLimitError,
    VersionConflictError,
)
from sosho_engine.spec.validation import SpecInvalidError

logger = logging.getLogger(__name__)
PAYLOAD_TOO_LARGE = 413
HTTP_CODES = {
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    PAYLOAD_TOO_LARGE: "payload_too_large",
}
ENGINE_CODES: list[tuple[type[EngineError], int, str]] = [
    (NotFoundError, 404, "not_found"),
    (ConflictError, 409, "conflict"),
    (RunLimitError, 409, "run_limit"),
    (PolicyError, 403, "policy_denied"),
    (RateLimitError, 429, "rate_limited"),
    (EngineError, 400, "bad_request"),
]


def envelope(
    code: str, message: str, issues: Sequence[JsonValue] = (), **extra: JsonValue
) -> dict[str, JsonValue]:
    return {"error": {"code": code, "message": message, "issues": list(issues), **extra}}


def envelope_bytes(code: str, message: str) -> bytes:
    return json.dumps(envelope(code, message)).encode()


Handler = Callable[[Request, Exception], Awaitable[JSONResponse]]


def _engine(status: int, code: str) -> Handler:
    async def handle(request: Request, error: Exception) -> JSONResponse:
        del request
        return JSONResponse(envelope(code, str(error)), status_code=status)

    return handle


async def _version_conflict(request: Request, error: Exception) -> JSONResponse:
    del request
    if not isinstance(error, VersionConflictError):
        return JSONResponse(envelope("conflict", str(error)), status_code=409)
    body = envelope("version_conflict", str(error), current_version=error.current_version)
    return JSONResponse(body, status_code=409)


async def _internal(request: Request, error: Exception) -> JSONResponse:
    logger.error(
        "unhandled error on %s %s",
        request.method,
        request.url.path,
        exc_info=(type(error), error, error.__traceback__),
    )
    return JSONResponse(envelope("internal_error", "internal error"), status_code=500)


async def _spec_invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    found = error.issues if isinstance(error, SpecInvalidError) else []
    issues: list[JsonValue] = [dict(asdict(issue)) for issue in found]
    return JSONResponse(envelope("spec_invalid", "the workflow is not valid", issues), 422)


LOCATION: TypeAdapter[list[str | int]] = TypeAdapter(list[str | int])


def _location(value: object) -> list[JsonValue]:
    return list(LOCATION.validate_python(value))


async def _request_invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    found: Sequence[Mapping[str, object]] = (
        error.errors() if isinstance(error, RequestValidationError) else []
    )
    issues: list[JsonValue] = [
        {
            "code": str(item["type"]),
            "message": str(item["msg"]),
            "node": None,
            "loc": _location(item["loc"]),
        }
        for item in found
    ]
    return JSONResponse(envelope("validation_error", "the request is not valid", issues), 422)


async def http_error(request: Request, error: Exception) -> JSONResponse:
    del request
    status = error.status_code if isinstance(error, HttpError) else 500
    detail = error.detail if isinstance(error, HttpError) else str(error)
    body = envelope(HTTP_CODES.get(status, "http_error"), str(detail))
    return JSONResponse(body, status_code=status)


def install_error_handlers(app: FastAPI) -> None:
    for kind, status, code in ENGINE_CODES:
        app.add_exception_handler(kind, _engine(status, code))
    app.add_exception_handler(VersionConflictError, _version_conflict)
    app.add_exception_handler(SpecInvalidError, _spec_invalid)
    app.add_exception_handler(RequestValidationError, _request_invalid)
    app.add_exception_handler(HttpError, http_error)
    app.add_exception_handler(Exception, _internal)
