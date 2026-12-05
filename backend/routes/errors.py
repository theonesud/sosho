import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import JsonValue, TypeAdapter
from pydantic_core import to_jsonable_python
from starlette.exceptions import HTTPException as HttpError

from backend.common.errors import AppError, ConflictError, InvalidError, NotFoundError

logger = logging.getLogger(__name__)
HTTP_CODES = {
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    413: "payload_too_large",
}
LOCATION: TypeAdapter[list[str | int]] = TypeAdapter(list[str | int])
Handler = Callable[[Request, Exception], Awaitable[JSONResponse]]


def envelope(code: str, message: str, **extra: JsonValue) -> dict[str, JsonValue]:
    return {"error": {"code": code, "message": message, **extra}}


def _invalid(error: InvalidError) -> JSONResponse:
    extra: dict[str, JsonValue] = {"problems": to_jsonable_python(error.problems)}
    if error.inputs is not None:
        extra["inputs"] = to_jsonable_python(error.inputs)
    return JSONResponse(envelope(error.code, str(error), **extra), status_code=422)


def _conflict(error: ConflictError) -> JSONResponse:
    if error.current_version is None:
        return JSONResponse(envelope("conflict", str(error)), status_code=409)
    body = envelope("version_conflict", str(error), current_version=error.current_version)
    return JSONResponse(body, status_code=409)


async def _app_error(request: Request, error: Exception) -> JSONResponse:
    del request
    if isinstance(error, InvalidError):
        return _invalid(error)
    if isinstance(error, ConflictError):
        return _conflict(error)
    if isinstance(error, NotFoundError):
        return JSONResponse(envelope("not_found", str(error)), status_code=404)
    return JSONResponse(envelope("bad_request", str(error)), status_code=400)


async def _request_invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    found: Sequence[Mapping[str, object]] = (
        error.errors() if isinstance(error, RequestValidationError) else []
    )
    issues: list[JsonValue] = [
        {
            "code": str(item["type"]),
            "message": str(item["msg"]),
            "loc": list[JsonValue](LOCATION.validate_python(item["loc"])),
        }
        for item in found
    ]
    body = envelope("validation_error", "the request is not valid", issues=issues)
    return JSONResponse(body, status_code=422)


async def http_error(request: Request, error: Exception) -> JSONResponse:
    del request
    status = error.status_code if isinstance(error, HttpError) else 500
    detail = error.detail if isinstance(error, HttpError) else str(error)
    return JSONResponse(envelope(HTTP_CODES.get(status, "http_error"), str(detail)), status)


async def _internal(request: Request, error: Exception) -> JSONResponse:
    logger.error(
        "unhandled error on %s %s",
        request.method,
        request.url.path,
        exc_info=(type(error), error, error.__traceback__),
    )
    return JSONResponse(envelope("internal_error", "internal error"), status_code=500)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(AppError, _app_error)
    app.add_exception_handler(RequestValidationError, _request_invalid)
    app.add_exception_handler(HttpError, http_error)
    app.add_exception_handler(Exception, _internal)
