import asyncio

from backend.packages.workflow.domain.nodes import Workflow, WorkflowNode
from backend.packages.workflow.domain.signatures import Resolver, workflow_signature
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.library.resolver import InMemoryResolver, LibraryResolver


def store_resolver(workflow: Workflow) -> Resolver:
    active = engine_context.current()
    known = InMemoryResolver()
    pending = [workflow]
    seen: set[tuple[str, int]] = set()
    while pending:
        current = pending.pop()
        for node in current.nodes:
            if not isinstance(node, WorkflowNode):
                continue
            ref = (node.settings.workflow_id, node.settings.version)
            record = None if ref in seen else active.workflows.get_version(*ref)
            seen.add(ref)
            if record is not None:
                known.workflows[ref] = workflow_signature(record.workflow)
                pending.append(record.workflow)
    return LibraryResolver(known, active.library.code)


async def resolver_for(workflow: Workflow) -> Resolver:
    return await asyncio.to_thread(store_resolver, workflow)
