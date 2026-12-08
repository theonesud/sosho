from pydantic import JsonValue

from backend.packages.workflow.domain.check import parse_workflow
from backend.packages.workflow.domain.derive import derive_workflow
from backend.packages.workflow.domain.nodes import Node, Workflow
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.upgrade import PORT_LISTS


def fill_ports(workflow: Workflow, resolver: Resolver) -> Workflow:
    results = derive_workflow(workflow, resolver)
    nodes: list[Node] = []
    for node in workflow.nodes:
        derived = results[node.id]
        if isinstance(derived, Problem):
            nodes.append(node)
        else:
            nodes.append(
                node.model_copy(update={"inputs": derived.inputs, "outputs": derived.outputs})
            )
    return workflow.model_copy(update={"nodes": nodes})


def load_workflow(data: JsonValue, resolver: Resolver) -> Workflow | list[Problem]:
    parsed = parse_workflow(data)
    if isinstance(parsed, list):
        return parsed
    return fill_ports(parsed, resolver)


def stored_form(workflow: Workflow) -> JsonValue:
    document = workflow.model_dump(mode="json")
    for node in document["nodes"]:
        for key in PORT_LISTS:
            node.pop(key, None)
    return document
