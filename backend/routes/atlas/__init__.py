from fastapi import APIRouter

from backend.routes.atlas import snapshot
from backend.routes.auth import AUTH

router = APIRouter(prefix="/atlas", dependencies=AUTH)
router.include_router(snapshot.router)
