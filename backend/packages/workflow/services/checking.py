import asyncio

from pydantic import BaseModel

from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.check import check_workflow
from backend.packages.workflow.domain.nodes import Workflow, WorkflowNode
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.triggers import hook_owners
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.resolvers import store_resolver
from backend.packages.workflow.library.roles import read_roles
from backend.packages.workflow.services.catalog import read_skills
from backend.packages.workflow.services.compat import PortOut, ports_out


class DerivedPorts(BaseModel):
    inputs: list[PortOut]
    outputs: list[PortOut]


class NodeUpdate(BaseModel):
    workflow_id: str
    version: int
    latest_version: int | None
    update_available: bool


class Checked(BaseModel):
    problems: list[Problem]
    derived: dict[str, DerivedPorts]
    updates: dict[str, NodeUpdate] = {}


def _catalogs() -> Catalogs:
    settings = engine_context.current().settings
    return Catalogs(
        roles=frozenset(role.name for role in read_roles(settings.models_file)),
        skills=frozenset(skill.name for skill in read_skills(settings.skills_dir)),
    )


def _updates(workflow: Workflow) -> dict[str, NodeUpdate]:
    store = engine_context.current().workflows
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
    active = engine_context.current()
    resolver = store_resolver(workflow)
    taken = hook_owners(active.workflows.latest_versions(), exclude=workflow.id)
    result = check_workflow(workflow, resolver, taken, _catalogs())
    derived = {
        node_id: DerivedPorts(inputs=ports_out(info.inputs), outputs=ports_out(info.outputs))
        for node_id, info in result.derived.items()
    }
    return Checked(problems=result.problems, derived=derived, updates=_updates(workflow))


async def check_draft(workflow: Workflow) -> Checked:
    return await asyncio.to_thread(_check, workflow)
