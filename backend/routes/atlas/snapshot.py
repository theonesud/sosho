import asyncio

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from backend.common.paths import REPO_ROOT
from backend.packages.atlas.service import (
    InvalidBrowsePathError,
    InvalidRepoPathError,
    InvalidSnapshotIdError,
    RepoNotFoundError,
    SnapshotInvalidError,
    SnapshotNotFoundError,
    SnapshotRefreshError,
    browse_folder,
    list_git_commits,
    list_repos,
    load_or_capture_commit_snapshot,
    load_snapshot_bytes,
    refresh_repo,
    register_repo,
    resolve_repo,
    unregister_repo,
)
from backend.routes.errors import envelope

router = APIRouter()


class RegisterRepoRequest(BaseModel):
    path: str
    graph_dir: str | None = None
    scan: bool = True
    deep: bool = True


@router.get("/snapshot")
async def get_snapshot(request: Request, repo: str | None = None) -> Response:
    settings = request.app.state.settings
    try:
        target = resolve_repo(settings.atlas_data_dir, repo)
        raw_bytes, etag = await asyncio.to_thread(load_snapshot_bytes, target.data_dir)
    except RepoNotFoundError as error:
        return JSONResponse(envelope("atlas_repo_not_found", str(error)), status_code=404)
    except SnapshotNotFoundError as error:
        return JSONResponse(envelope("atlas_snapshot_missing", str(error)), status_code=404)
    except SnapshotInvalidError as error:
        return JSONResponse(envelope("atlas_snapshot_invalid", str(error)), status_code=500)
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=raw_bytes, media_type="application/json", headers=headers)


@router.get("/repos")
async def get_repos(request: Request) -> JSONResponse:
    settings = request.app.state.settings
    repos = await asyncio.to_thread(list_repos, settings.atlas_data_dir)
    return JSONResponse({"repos": [r.to_dict() for r in repos]})


@router.post("/repos")
async def post_repo(request: Request, body: RegisterRepoRequest) -> JSONResponse:
    settings = request.app.state.settings
    try:
        repo = await asyncio.to_thread(
            register_repo,
            settings.atlas_data_dir,
            body.path,
            body.graph_dir,
        )
        if body.scan:
            await refresh_repo(repo, REPO_ROOT / "atlas", deep=body.deep)
            repo = resolve_repo(settings.atlas_data_dir, repo.id)
    except InvalidRepoPathError as error:
        return JSONResponse(envelope("atlas_invalid_repo", str(error)), status_code=400)
    except SnapshotRefreshError as error:
        return JSONResponse(envelope("atlas_refresh_failed", str(error)), status_code=500)
    return JSONResponse(repo.to_dict())


@router.delete("/repos/{repo_id}")
async def delete_repo(request: Request, repo_id: str) -> JSONResponse:
    settings = request.app.state.settings
    try:
        await asyncio.to_thread(unregister_repo, settings.atlas_data_dir, repo_id)
    except InvalidRepoPathError as error:
        return JSONResponse(envelope("atlas_invalid_repo", str(error)), status_code=400)
    except RepoNotFoundError as error:
        return JSONResponse(envelope("atlas_repo_not_found", str(error)), status_code=404)
    return JSONResponse({"removed": repo_id})


@router.get("/browse")
async def get_browse(path: str | None = None) -> JSONResponse:
    try:
        listing = await asyncio.to_thread(browse_folder, path)
    except InvalidBrowsePathError as error:
        return JSONResponse(envelope("atlas_invalid_path", str(error)), status_code=400)
    return JSONResponse(listing)


@router.post("/refresh")
async def post_refresh(request: Request, repo: str | None = None, deep: bool = True) -> Response:
    settings = request.app.state.settings
    try:
        target = resolve_repo(settings.atlas_data_dir, repo)
        raw_bytes, etag = await refresh_repo(target, REPO_ROOT / "atlas", deep=deep)
    except RepoNotFoundError as error:
        return JSONResponse(envelope("atlas_repo_not_found", str(error)), status_code=404)
    except SnapshotRefreshError as error:
        return JSONResponse(envelope("atlas_refresh_failed", str(error)), status_code=500)
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    return Response(content=raw_bytes, media_type="application/json", headers=headers)


@router.get("/snapshots")
async def get_snapshots(
    request: Request,
    repo: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    q: str | None = Query(None, max_length=200),
) -> JSONResponse:
    settings = request.app.state.settings
    try:
        target = resolve_repo(settings.atlas_data_dir, repo)
        commits, has_more = await list_git_commits(target, limit=limit, offset=offset, q=q)
    except RepoNotFoundError as error:
        return JSONResponse(envelope("atlas_repo_not_found", str(error)), status_code=404)
    return JSONResponse({"commits": commits, "has_more": has_more})


@router.get("/snapshots/{snap_id}")
async def get_saved_snapshot(request: Request, snap_id: str, repo: str | None = None) -> Response:
    settings = request.app.state.settings
    try:
        target = resolve_repo(settings.atlas_data_dir, repo)
        raw_bytes, etag = await load_or_capture_commit_snapshot(
            target, REPO_ROOT / "atlas", snap_id
        )
    except InvalidSnapshotIdError as error:
        return JSONResponse(envelope("atlas_invalid_snapshot", str(error)), status_code=400)
    except (RepoNotFoundError, SnapshotNotFoundError) as error:
        return JSONResponse(envelope("atlas_snapshot_missing", str(error)), status_code=404)
    except SnapshotInvalidError as error:
        return JSONResponse(envelope("atlas_snapshot_invalid", str(error)), status_code=500)
    except SnapshotRefreshError as error:
        return JSONResponse(envelope("atlas_snapshot_error", str(error)), status_code=500)
    headers = {"ETag": etag, "Cache-Control": "no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=raw_bytes, media_type="application/json", headers=headers)
