import asyncio

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from backend.packages.atlas.service import (
    SnapshotInvalidError,
    SnapshotNotFoundError,
    load_snapshot_bytes,
)
from backend.routes.errors import envelope

router = APIRouter()


@router.get("/snapshot")
async def get_snapshot(request: Request) -> Response:
    settings = request.app.state.settings
    try:
        raw_bytes, etag = await asyncio.to_thread(load_snapshot_bytes, settings.atlas_data_dir)
    except SnapshotNotFoundError as error:
        return JSONResponse(envelope("atlas_snapshot_missing", str(error)), status_code=404)
    except SnapshotInvalidError as error:
        return JSONResponse(envelope("atlas_snapshot_invalid", str(error)), status_code=500)
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=raw_bytes, media_type="application/json", headers=headers)
