from dataclasses import dataclass, field

from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import ValueType, same_type


@dataclass
class Derived:
    inputs: list[Port]
    outputs: list[Port]
    conflicts: list[str] = field(default_factory=list[str])


def add_input(derived: Derived, name: str, value_type: ValueType) -> bool:
    for port in derived.inputs:
        if port.name == name:
            if not same_type(port.type, value_type):
                derived.conflicts.append(f"input {name} is used with two different types")
            return False
    derived.inputs.append(Port(name=name, type=value_type))
    return True
