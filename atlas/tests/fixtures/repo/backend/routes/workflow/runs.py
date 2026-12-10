from fastapi import APIRouter

router = APIRouter()


@router.get("/runs/{run_id}")
def get_run(run_id: str) -> str:
    return run_state(run_id)


@router.post("/runs/{run_id}/cancel", status_code=202)
def cancel_run(run_id: str) -> str:
    return run_id


def run_state(run_id: str) -> str:
    return run_id
