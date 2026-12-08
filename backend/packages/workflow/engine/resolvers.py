import asyncio

from backend.packages.workflow.domain.derive import signature_of
from backend.packages.workflow.domain.nodes import Workflow, WorkflowNode
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.library.resolver import InMemoryResolver, LibraryResolver


def _stored(workflow: Workflow) -> dict[tuple[str, int | None], Workflow]:
    active = engine_context.current()
    found: dict[tuple[str, int | None], Workflow] = {}
    seen: set[tuple[str, int | None]] = set()
    pending = [workflow]
    while pending:
        current = pending.pop()
        for node in current.nodes:
            if not isinstance(node, WorkflowNode):
                continue
            ref = (node.settings.workflow_id, node.settings.version)
            record = None if ref in seen else active.workflows.get_version(*ref)
            seen.add(ref)
            if record is not None:
                found[ref] = record.workflow
                pending.append(record.workflow)
    return found


def store_resolver(workflow: Workflow) -> Resolver:
    active = engine_context.current()
    stored = _stored(workflow)
    known = InMemoryResolver()
    resolver = LibraryResolver(known, active.library.code)

    def build(ref: tuple[str, int | None], building: frozenset[tuple[str, int | None]]) -> None:
        if ref in known.workflows or ref in building:
            return
        for node in stored[ref].nodes:
            if isinstance(node, WorkflowNode):
                child = (node.settings.workflow_id, node.settings.version)
                if child in stored:
                    build(child, building | {ref})
        known.workflows[ref] = signature_of(stored[ref], resolver)

    for ref in stored:
        build(ref, frozenset())
    return resolver


async def resolver_for(workflow: Workflow) -> Resolver:
    return await asyncio.to_thread(store_resolver, workflow)
