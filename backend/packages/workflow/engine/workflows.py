from backend.packages.workflow.engine.node_workflow import node_workflow, rerun_workflow
from backend.packages.workflow.engine.run_loop import run_workflow

REGISTERED = (run_workflow, node_workflow, rerun_workflow)
