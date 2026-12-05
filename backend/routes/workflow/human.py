import asyncio

from fastapi import APIRouter
from pydantic import BaseModel, JsonValue

from backend.common.clock import utc_now
from backend.database.workflow.records import HumanRequest
from backend.packages.workflow.domain.errors import ConflictError, NotFoundError, ReplyInvalidError
from backend.packages.workflow.domain.types import NamedType, ObjectType
from backend.packages.workflow.domain.values import check_value
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.human_reply import Reply, deliver, reply_of

router = APIRouter()


class ReplyBody(BaseModel):
    values: dict[str, JsonValue] = {}


async def _get(request_id: str) -> HumanRequest:
    found = await asyncio.to_thread(engine_context.current().store.read_request, request_id)
    if found is None:
        raise NotFoundError(f"Request {request_id} was not found.")
    return found


def _problems(request: HumanRequest, values: dict[str, JsonValue]) -> list[str]:
    fields = [NamedType.model_validate({"name": f.name, "type": f.type}) for f in request.fields]
    if not fields:
        return [f"value.{name}: unknown field" for name in values]
    return check_value(ObjectType(fields=fields), values, "value")


async def _refuse_answered(request: HumanRequest, wanted: Reply) -> None:
    if request.status != "pending" and reply_of(request) == wanted:
        store = engine_context.current().store
        open_ones = await asyncio.to_thread(store.unfinished_answers, request.run_id)
        if any(r.id == request.id for r in open_ones):
            await deliver(request)
    raise ConflictError(f"Request {request.id} is already answered.")


async def _answer(request: HumanRequest, status: str, reply: Reply) -> HumanRequest:
    store = engine_context.current().store
    claimed = await asyncio.to_thread(
        store.answer_request, request.id, status, reply.values, utc_now()
    )
    if not claimed:
        raise ConflictError(f"Request {request.id} is already answered.")
    try:
        await deliver(request.model_copy(update={"status": status, "values": reply.values}))
    except Exception:
        await asyncio.to_thread(store.reopen_request, request.id)
        raise
    return await _get(request.id)


@router.get("/human/requests")
async def list_requests() -> list[HumanRequest]:
    return await asyncio.to_thread(engine_context.current().store.pending_requests)


@router.get("/runs/{run_id}/human/requests")
async def list_run_requests(run_id: str) -> list[HumanRequest]:
    store = engine_context.current().store
    if await asyncio.to_thread(store.run_status, run_id) is None:
        raise NotFoundError(f"Run {run_id} was not found.")
    return await asyncio.to_thread(store.pending_requests, run_id)


@router.get("/human/requests/{request_id}")
async def get_request(request_id: str) -> HumanRequest:
    return await _get(request_id)


@router.post("/human/requests/{request_id}/reply")
async def reply(request_id: str, body: ReplyBody) -> HumanRequest:
    request = await _get(request_id)
    wanted = Reply(action="reply", values=body.values)
    if request.status != "pending":
        await _refuse_answered(request, wanted)
    problems = _problems(request, body.values)
    if problems:
        raise ReplyInvalidError(problems)
    return await _answer(request, "replied", wanted)


@router.post("/human/requests/{request_id}/reject")
async def reject(request_id: str) -> HumanRequest:
    request = await _get(request_id)
    if request.status != "pending":
        await _refuse_answered(request, Reply(action="reject"))
    if not request.allow_reject:
        raise ConflictError(f"Request {request_id} does not allow reject.")
    return await _answer(request, "rejected", Reply(action="reject"))
