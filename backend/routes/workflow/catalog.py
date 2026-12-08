import asyncio

from fastapi import APIRouter

from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.library import catalog
from backend.packages.workflow.library.roles import Role, read_roles
from backend.packages.workflow.library.tools import TOOLS_ENTRY, ToolInfo, parse_tools
from backend.packages.workflow.services import catalog as services_catalog
from backend.packages.workflow.services.catalog import Prompt, Skill
from backend.packages.workflow.services.compat import LibraryItemOut, library_item_out

router = APIRouter(prefix="/catalog")


@router.get("/library")
async def library() -> list[LibraryItemOut]:
    latest = await asyncio.to_thread(engine_context.current().library.latest_all)
    items = [*catalog.library_items(), *catalog.custom_items(latest)]
    return [library_item_out(item) for item in items]


@router.get("/roles")
async def roles() -> list[Role]:
    return await asyncio.to_thread(read_roles, engine_context.current().settings.models_file)


@router.get("/skills")
async def skills() -> list[Skill]:
    return await asyncio.to_thread(
        services_catalog.read_skills, engine_context.current().settings.skills_dir
    )


@router.get("/prompts")
async def prompts() -> list[Prompt]:
    return await asyncio.to_thread(
        services_catalog.read_prompts, engine_context.current().settings.prompts_dir
    )


@router.get("/tools")
async def tools() -> list[ToolInfo]:
    text = await asyncio.to_thread(engine_context.current().store.read_catalog, TOOLS_ENTRY)
    return parse_tools(text)
