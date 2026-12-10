from fastapi import APIRouter

from backend.routes.workflow import items

from . import runs

router = APIRouter(prefix="/workflow")
for part in (items.router, runs.router):
    router.include_router(part)
