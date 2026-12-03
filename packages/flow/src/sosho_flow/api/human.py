import asyncio

from dbos import DBOS
from fastapi import APIRouter
from pydantic import BaseModel, JsonValue

from sosho_flow import service
from sosho_flow.errors import ConflictError, NotFoundError, ReplyInvalidError
from sosho_flow.human import HUMAN_TOPIC, Reply
from sosho_flow.node_run import utc_now
from sosho_flow.records import HumanRequest
from sosho_flow.value_types import NamedType, ObjectType
from sosho_flow.values import check_value

router = APIRouter()


class ReplyBody(BaseModel):
    values: dict[str, JsonValue] = {}


async def _get(request_id: str) -> HumanRequest:
    found = await asyncio.to_thread(service.current().store.read_request, request_id)
    if found is None:
        raise NotFoundError(f"Request {request_id} was not found.")
    return found


def _problems(request: HumanRequest, values: dict[str, JsonValue]) -> list[str]:
    fields = [NamedType(name=f.name, type=f.type) for f in request.fields]
    if not fields:
        return [f"value.{name}: unknown field" for name in values]
    return check_value(ObjectType(fields=fields), values, "value")


async def _answer(request: HumanRequest, status: str, reply: Reply) -> HumanRequest:
    store = service.current().store
    claimed = await asyncio.to_thread(
        store.answer_request, request.id, status, reply.values, utc_now()
    )
    if not claimed:
        raise ConflictError(f"Request {request.id} is already answered.")
    try:
        await DBOS.send_async(request.workflow_id, reply.model_dump(mode="json"), HUMAN_TOPIC)
    except Exception:
        await asyncio.to_thread(store.reopen_request, request.id)
        raise
    return await _get(request.id)


@router.get("/human/requests")
async def list_requests() -> list[HumanRequest]:
    return await asyncio.to_thread(service.current().store.pending_requests)


@router.get("/runs/{run_id}/human/requests")
async def list_run_requests(run_id: str) -> list[HumanRequest]:
    store = service.current().store
    if await asyncio.to_thread(store.run_status, run_id) is None:
        raise NotFoundError(f"Run {run_id} was not found.")
    return await asyncio.to_thread(store.pending_requests, run_id)


@router.get("/human/requests/{request_id}")
async def get_request(request_id: str) -> HumanRequest:
    return await _get(request_id)


@router.post("/human/requests/{request_id}/reply")
async def reply(request_id: str, body: ReplyBody) -> HumanRequest:
    request = await _get(request_id)
    if request.status != "pending":
        raise ConflictError(f"Request {request_id} is already answered.")
    problems = _problems(request, body.values)
    if problems:
        raise ReplyInvalidError(problems)
    return await _answer(request, "replied", Reply(action="reply", values=body.values))


@router.post("/human/requests/{request_id}/reject")
async def reject(request_id: str) -> HumanRequest:
    request = await _get(request_id)
    if request.status != "pending":
        raise ConflictError(f"Request {request_id} is already answered.")
    if not request.allow_reject:
        raise ConflictError(f"Request {request_id} does not allow reject.")
    return await _answer(request, "rejected", Reply(action="reject"))
