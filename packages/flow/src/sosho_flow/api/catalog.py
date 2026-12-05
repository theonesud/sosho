import asyncio

from fastapi import APIRouter

from sosho_flow import catalog, service
from sosho_flow.catalog import LibraryItem, Prompt, Role, Skill, ToolInfo

router = APIRouter(prefix="/catalog")


@router.get("/library")
async def library() -> list[LibraryItem]:
    latest = await asyncio.to_thread(service.current().library.latest_all)
    return [*catalog.library_items(), *catalog.custom_items(latest)]


@router.get("/roles")
async def roles() -> list[Role]:
    return await asyncio.to_thread(catalog.read_roles, service.current().settings.models_file)


@router.get("/skills")
async def skills() -> list[Skill]:
    return await asyncio.to_thread(catalog.read_skills, service.current().settings.skills_dir)


@router.get("/prompts")
async def prompts() -> list[Prompt]:
    return await asyncio.to_thread(catalog.read_prompts, service.current().settings.prompts_dir)


@router.get("/tools")
async def tools() -> list[ToolInfo]:
    text = await asyncio.to_thread(service.current().store.read_catalog, catalog.TOOLS_ENTRY)
    return catalog.parse_tools(text)
