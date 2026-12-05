from fastapi import APIRouter

from backend.routes.auth import AUTH
from backend.routes.workflow import catalog, hooks, human, library, runs, workflows

router = APIRouter(prefix="/workflow", dependencies=AUTH)
for part in (
    workflows.router,
    catalog.router,
    library.router,
    runs.router,
    human.router,
    hooks.router,
):
    router.include_router(part)
