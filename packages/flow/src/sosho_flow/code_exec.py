import asyncio

from pydantic import JsonValue

from sosho_flow import host_runtime, node_context, runtime
from sosho_flow.agent_executor import run_folder
from sosho_flow.code_items import source_for
from sosho_flow.code_parse import parse_code
from sosho_flow.code_sandbox import Sandbox, run_in_container
from sosho_flow.errors import NodeError
from sosho_flow.host_runtime import HostRuntime
from sosho_flow.library_store import LibraryStore


def _host() -> HostRuntime:
    try:
        return host_runtime.current()
    except NodeError as error:
        raise NodeError("Code nodes run only in the flow host worker.") from error


def _source(item: str, settings: dict[str, JsonValue]) -> str:
    library = LibraryStore(runtime.current().engine)
    found = source_for(item, settings, library.code)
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
