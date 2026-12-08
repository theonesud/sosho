from collections.abc import Mapping
from typing import Literal

from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import Wire
from backend.packages.workflow.domain.ports import Port

ValueSource = Literal["wired", "typed", "default", "missing"]


def value_source(port: Port, wire: Wire | None, fixed: Mapping[str, JsonValue]) -> ValueSource:
    if wire is not None:
        return "wired"
    if port.name in fixed:
        return "typed"
    if port.default is not None or port.optional:
        return "default"
    return "missing"
