import hashlib


def node_run_id(run_id: str, node_id: str, attempt: int) -> str:
    return f"{run_id}:{node_id}:{attempt}"


def sub_run_id(run_id: str, node_id: str, attempt: int) -> str:
    digest = hashlib.sha256(f"{run_id}:{node_id}:{attempt}".encode()).hexdigest()
    return f"sub-{digest[:32]}"


def rerun_id(run_id: str, node_id: str, attempt: int) -> str:
    return f"{run_id}:{node_id}:rerun:{attempt}"
