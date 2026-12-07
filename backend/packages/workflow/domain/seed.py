from backend.packages.workflow.domain.nodes import (
    EndNode,
    EndSettings,
    StartNode,
    StartSettings,
    Workflow,
)


def seed_workflow(workflow_id: str) -> Workflow:
    start = StartNode(id="start", title="Start", settings=StartSettings())
    end = EndNode(id="end", title="End", settings=EndSettings())
    return Workflow(id=workflow_id, nodes=[start, end], wires=[])
