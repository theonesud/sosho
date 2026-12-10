from backend.graph import d

VALUE = d.VALUE


def used_helper() -> int:
    return 1


def unused_helper() -> int:
    return used_helper() + 1
