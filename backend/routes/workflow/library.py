import asyncio
from datetime import UTC, datetime

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.database.workflow.library import CodeRecord
from backend.packages.workflow.domain.errors import CodeInvalidError, NotFoundError
from backend.packages.workflow.domain.types import IDENTIFIER
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.library.code.ids import library_item
from backend.packages.workflow.library.code.parse import MAX_CODE_CHARS, parse_code
from backend.packages.workflow.services.compat import (
    CodeParseOut,
    PortOut,
    code_parse_out,
    ports_out,
)

router = APIRouter(prefix="/library/code")


class CodeBody(BaseModel):
    code: str = Field(max_length=MAX_CODE_CHARS)


class CodeSave(CodeBody):
    id: str = Field(pattern=IDENTIFIER, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class CodeItem(BaseModel):
    id: str
    item: str
    version: int
    name: str
    description: str
    code: str
    created_at: datetime
    inputs: list[PortOut]
    outputs: list[PortOut]


def _item(record: CodeRecord) -> CodeItem:
    parsed = parse_code(record.code)
    return CodeItem(
        id=record.item_id,
        item=library_item(record.item_id),
        version=record.version,
        name=record.name,
        description=record.description,
        code=record.code,
        created_at=record.created_at,
        inputs=ports_out(parsed.inputs),
        outputs=ports_out(parsed.outputs),
    )


@router.post("/parse")
async def parse(body: CodeBody) -> CodeParseOut:
    return code_parse_out(await asyncio.to_thread(parse_code, body.code))


@router.post("", status_code=201)
async def save(body: CodeSave) -> CodeItem:
    parsed = await asyncio.to_thread(parse_code, body.code)
    if parsed.problems:
        raise CodeInvalidError(parsed.problems)
    library = engine_context.current().library
    record = await asyncio.to_thread(
        library.add, body.id, body.name, body.description, body.code, datetime.now(UTC)
    )
    return _item(record)


@router.get("")
async def list_items() -> list[CodeItem]:
    records = await asyncio.to_thread(engine_context.current().library.latest_all)
    return [_item(record) for record in records]


@router.get("/{item_id}")
async def latest(item_id: str) -> CodeItem:
    record = await asyncio.to_thread(engine_context.current().library.latest, item_id)
    if record is None:
        raise NotFoundError(f"Library item code:{item_id} was not found.")
    return _item(record)


@router.get("/{item_id}/versions")
async def versions(item_id: str) -> list[int]:
    found = await asyncio.to_thread(engine_context.current().library.versions, item_id)
    if not found:
        raise NotFoundError(f"Library item code:{item_id} was not found.")
    return found


@router.get("/{item_id}/versions/{version}")
async def version(item_id: str, version: int) -> CodeItem:
    record = await asyncio.to_thread(engine_context.current().library.get, item_id, version)
    if record is None:
        raise NotFoundError(f"Library item code:{item_id} has no version {version}.")
    return _item(record)
