from backend.packages.workflow.domain.nodes import WebhookMethod


def hook_path(workflow_id: str, method: WebhookMethod) -> str:
    return method.path or workflow_id
