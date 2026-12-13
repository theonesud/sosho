import asyncio

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse, Response

from backend.packages.atlas.service import (
    SnapshotInvalidError,
    SnapshotNotFoundError,
    SnippetForbiddenError,
    SnippetInvalidError,
    SnippetNotFoundError,
    load_snapshot_bytes,
    read_code_snippet,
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


@router.get("/snippet")
async def get_snippet(
    request: Request,
    file: str = Query(min_length=1),
    start: int = Query(default=1, ge=1),
    end: int = Query(default=40, ge=1),
) -> Response:
    settings = request.app.state.settings
    try:
        payload = await asyncio.to_thread(read_code_snippet, settings.repo_root, file, start, end)
    except SnippetInvalidError as error:
        return JSONResponse(envelope("atlas_snippet_invalid", str(error)), status_code=400)
    except SnippetForbiddenError as error:
        return JSONResponse(envelope("atlas_snippet_forbidden", str(error)), status_code=403)
    except SnippetNotFoundError as error:
        return JSONResponse(envelope("atlas_snippet_missing", str(error)), status_code=404)
    return JSONResponse(payload)
