import asyncio

from pydantic import JsonValue

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import node_context
from backend.packages.workflow.engine.paths import run_folder
from backend.packages.workflow.host import context as host_context
from backend.packages.workflow.host.code.sandbox import Sandbox, run_in_container
from backend.packages.workflow.host.context import HostContext
from backend.packages.workflow.library.code.parse import parse_code
from backend.packages.workflow.library.code.source import source_for


def _host() -> HostContext:
    try:
        return host_context.current()
    except NodeError as error:
        raise NodeError("Code nodes run only in the workflow host worker.") from error


def _source(item: str, settings: dict[str, JsonValue]) -> str:
    found = source_for(item, settings, engine_context.current().library.code)
    if isinstance(found, list):
        raise NodeError(" ".join(found))
    return found


async def run_code(
    item: str, settings: dict[str, JsonValue], inputs: dict[str, JsonValue]
) -> dict[str, JsonValue]:
    host = _host()
    context = node_context.current()
    if context is None:
        raise NodeError("A code node needs a run.")
    folder = run_folder(host.settings.runs_dir, context.run_id)
    await asyncio.to_thread(folder.mkdir, parents=True, exist_ok=True)
    source = await asyncio.to_thread(_source, item, settings)
    parsed = parse_code(source)
    if parsed.problems or parsed.function is None:
        raise NodeError(" ".join(parsed.problems))
    value = await run_in_container(
        Sandbox(host.settings.code_image, folder), source, parsed.function, inputs
    )
    if not parsed.object_result:
        return {"result": value}
    if not isinstance(value, dict):
        raise NodeError("The function must return a TypedDict value.")
    return value
