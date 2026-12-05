import asyncio
from typing import Literal

from dbos import DBOS
from pydantic import BaseModel, JsonValue

from backend.database.workflow.records import HumanRequest
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.messages import HUMAN_TOPIC

Action = Literal["reply", "reject", "cancel"]
ACTIONS: dict[str, Action] = {
    "replied": "reply",
    "rejected": "reject",
    "cancelled": "cancel",
}


class Reply(BaseModel):
    action: Action
    values: dict[str, JsonValue] = {}


def reply_of(request: HumanRequest) -> Reply:
    return Reply(action=ACTIONS[request.status], values=request.values)


async def deliver(request: HumanRequest) -> None:
    await DBOS.send_async(
        request.dbos_id,
        reply_of(request).model_dump(mode="json"),
        HUMAN_TOPIC,
        idempotency_key=request.id,
    )


async def repair_replies(run_id: str | None = None) -> int:
    store = engine_context.current().store
    found = await asyncio.to_thread(store.unfinished_answers, run_id)
    for request in found:
        await deliver(request)
    return len(found)
