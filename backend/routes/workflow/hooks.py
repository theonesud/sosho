import asyncio

from fastapi import APIRouter, Request
from pydantic import JsonValue, TypeAdapter, ValidationError

from backend.packages.workflow.domain.errors import BadRequestError, ConflictError, NotFoundError
from backend.packages.workflow.domain.triggers import hook_claims
from backend.packages.workflow.engine import context as engine_context
from backend.routes.workflow.runs import RunRef, launch

router = APIRouter()
BODY: TypeAdapter[JsonValue] = TypeAdapter(JsonValue)


async def _inputs(request: Request) -> dict[str, JsonValue]:
    raw = await request.body()
    if not raw:
        return {}
    try:
        parsed = BODY.validate_json(raw)
    except ValidationError as error:
        raise BadRequestError("The request body is not valid JSON.") from error
    if not isinstance(parsed, dict):
        raise BadRequestError("The request body must be a JSON object.")
    return parsed


@router.post("/hooks/{path}", status_code=202)
async def webhook(path: str, request: Request) -> RunRef:
    latest = await asyncio.to_thread(engine_context.current().workflows.latest_versions)
    claims = hook_claims(latest, path)
    if not claims:
        raise NotFoundError(f"No workflow has the webhook path {path}.")
    if len(claims) > 1:
        names = ", ".join(sorted(item.workflow_id for item in claims))
        raise ConflictError(f"The webhook path {path} belongs to more than one workflow: {names}.")
    return await launch(claims[0], await _inputs(request))
