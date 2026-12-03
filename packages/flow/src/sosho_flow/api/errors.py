import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import JsonValue, TypeAdapter
from starlette.exceptions import HTTPException as HttpError

from sosho_flow.errors import (
    BadRequestError,
    CodeInvalidError,
    ConflictError,
    NotFoundError,
    ReplyInvalidError,
)
from sosho_flow.problems import Problem
from sosho_flow.records import InputProblem, Refusal
from sosho_flow.workflow_store import VersionConflictError, WorkflowExistsError

logger = logging.getLogger(__name__)
HTTP_CODES = {
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    413: "payload_too_large",
}
PROBLEMS: TypeAdapter[list[Problem]] = TypeAdapter(list[Problem])
INPUT_PROBLEMS: TypeAdapter[list[InputProblem]] = TypeAdapter(list[InputProblem])
LOCATION: TypeAdapter[list[str | int]] = TypeAdapter(list[str | int])
Handler = Callable[[Request, Exception], Awaitable[JSONResponse]]


class RefusedError(Exception):
    def __init__(self, refusal: Refusal) -> None:
        super().__init__(refusal.reason)
        self.refusal = refusal


class ProblemsError(Exception):
    def __init__(self, message: str, problems: list[Problem]) -> None:
        super().__init__(message)
        self.problems = problems


def envelope(code: str, message: str, **extra: JsonValue) -> dict[str, JsonValue]:
    return {"error": {"code": code, "message": message, **extra}}


def _simple(status: int, code: str) -> Handler:
    async def handle(request: Request, error: Exception) -> JSONResponse:
        del request
        return JSONResponse(envelope(code, str(error)), status_code=status)

    return handle


async def _version_conflict(request: Request, error: Exception) -> JSONResponse:
    del request
    current = error.current_version if isinstance(error, VersionConflictError) else 0
    body = envelope("version_conflict", str(error), current_version=current)
    return JSONResponse(body, status_code=409)


async def _refused(request: Request, error: Exception) -> JSONResponse:
    del request
    if not isinstance(error, RefusedError):
        return JSONResponse(envelope("refused", str(error)), status_code=422)
    refusal = error.refusal
    body = envelope(
        "refused",
        refusal.reason,
        problems=PROBLEMS.dump_python(refusal.problems, mode="json"),
        inputs=INPUT_PROBLEMS.dump_python(refusal.inputs, mode="json"),
    )
    return JSONResponse(body, status_code=422)


async def _problems(request: Request, error: Exception) -> JSONResponse:
    del request
    found = error.problems if isinstance(error, ProblemsError) else []
    body = envelope(
        "workflow_invalid", str(error), problems=PROBLEMS.dump_python(found, mode="json")
    )
    return JSONResponse(body, status_code=422)


async def _code_invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    found = error.problems if isinstance(error, CodeInvalidError) else []
    body = envelope("code_invalid", str(error), problems=list[JsonValue](found))
    return JSONResponse(body, status_code=422)


async def _reply_invalid(request: Request, error: Exception) -> JSONResponse:
    del request
    found = error.problems if isinstance(error, ReplyInvalidError) else []
    body = envelope("reply_invalid", str(error), problems=list[JsonValue](found))
    return JSONResponse(body, status_code=422)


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


async def _http_error(request: Request, error: Exception) -> JSONResponse:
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
    app.add_exception_handler(NotFoundError, _simple(404, "not_found"))
    app.add_exception_handler(BadRequestError, _simple(400, "bad_request"))
    app.add_exception_handler(WorkflowExistsError, _simple(409, "conflict"))
    app.add_exception_handler(ConflictError, _simple(409, "conflict"))
    app.add_exception_handler(VersionConflictError, _version_conflict)
    app.add_exception_handler(RefusedError, _refused)
    app.add_exception_handler(ProblemsError, _problems)
    app.add_exception_handler(CodeInvalidError, _code_invalid)
    app.add_exception_handler(ReplyInvalidError, _reply_invalid)
    app.add_exception_handler(RequestValidationError, _request_invalid)
    app.add_exception_handler(HttpError, _http_error)
    app.add_exception_handler(Exception, _internal)
