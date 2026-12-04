import asyncio

from pydantic import BaseModel

from sosho_flow import service
from sosho_flow.check import check_workflow
from sosho_flow.derive import Derived, derive_ports
from sosho_flow.functions import LibraryResolver
from sosho_flow.model import Workflow, WorkflowNode
from sosho_flow.problems import Problem
from sosho_flow.resolver import InMemoryResolver, Resolver, workflow_signature
from sosho_flow.settings import Port
from sosho_flow.triggers import hook_owners


class DerivedPorts(BaseModel):
    inputs: list[Port]
    outputs: list[Port]


class NodeUpdate(BaseModel):
    workflow_id: str
    version: int
    latest_version: int | None
    update_available: bool


class Checked(BaseModel):
    problems: list[Problem]
    derived: dict[str, DerivedPorts]
    updates: dict[str, NodeUpdate] = {}


def _resolver(workflow: Workflow) -> Resolver:
    store = service.current().workflows
    store_library = service.current().library
    known = InMemoryResolver()
    pending = [workflow]
    seen: set[tuple[str, int]] = set()
    while pending:
        current = pending.pop()
        for node in current.nodes:
            if not isinstance(node, WorkflowNode):
                continue
            ref = (node.settings.workflow_id, node.settings.version)
            record = None if ref in seen else store.get_version(*ref)
            seen.add(ref)
            if record is not None:
                known.workflows[ref] = workflow_signature(record.workflow)
                pending.append(record.workflow)
    return LibraryResolver(known, store_library.code)


async def resolver_for(workflow: Workflow) -> Resolver:
    return await asyncio.to_thread(_resolver, workflow)


def _derived(workflow: Workflow, resolver: Resolver) -> dict[str, DerivedPorts]:
    found: dict[str, DerivedPorts] = {}
    for node in workflow.nodes:
        derived = derive_ports(node, resolver)
        if isinstance(derived, Derived):
            found.setdefault(node.id, DerivedPorts(inputs=derived.inputs, outputs=derived.outputs))
    return found


def _updates(workflow: Workflow) -> dict[str, NodeUpdate]:
    store = service.current().workflows
    found: dict[str, NodeUpdate] = {}
    for node in workflow.nodes:
        if isinstance(node, WorkflowNode):
            source = store.get(node.settings.workflow_id)
            latest = source.latest_version if source else None
            version = node.settings.version
            found[node.id] = NodeUpdate(
                workflow_id=node.settings.workflow_id,
                version=version,
                latest_version=latest,
                update_available=latest is not None and latest > version,
            )
    return found


def _check(workflow: Workflow) -> Checked:
    active = service.current()
    resolver = _resolver(workflow)
    taken = hook_owners(active.workflows.latest_versions(), exclude=workflow.id)
    problems = check_workflow(workflow, resolver, taken)
    return Checked(
        problems=problems, derived=_derived(workflow, resolver), updates=_updates(workflow)
    )


async def check_draft(workflow: Workflow) -> Checked:
    return await asyncio.to_thread(_check, workflow)
