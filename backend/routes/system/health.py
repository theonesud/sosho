from fastapi import APIRouter, Request
from pydantic import BaseModel

from backend.routes.settings import ApiSettings

router = APIRouter()


class Health(BaseModel):
    status: str
    app_version: str


@router.get("/health")
async def health(request: Request) -> Health:
    settings: ApiSettings = request.app.state.settings
    return Health(status="ok", app_version=settings.app_version)
