from fastapi import APIRouter

router = APIRouter(prefix="/items")


@router.get("")
def list_items() -> list[str]:
    return []


@router.post("", status_code=201)
def create_item() -> str:
    return "x"


@router.get("/{item_id}")
def get_item(item_id: str) -> str:
    return item_id
