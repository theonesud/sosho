INLINE_ITEM = "code:inline"
ITEM_PREFIX = "code:"


def is_code_item(item: str) -> bool:
    return item.startswith(ITEM_PREFIX)


def library_item(item_id: str) -> str:
    return f"{ITEM_PREFIX}{item_id}"
