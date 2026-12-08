from dataclasses import dataclass, field

from backend.packages.workflow.domain.nodes import Wire
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import ObjectType, ValueType, same_type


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


@dataclass(frozen=True)
class Feed:
    wire: Wire
    type: ValueType

    @property
    def name(self) -> str:
        return self.wire.to_port


def resolve_output(outputs: list[Port], path: str) -> ValueType | None:
    head, *rest = path.split(".")
    current: ValueType | None = next((p.type for p in outputs if p.name == head), None)
    for name in rest:
        if not isinstance(current, ObjectType):
            return None
        current = next((f.type for f in current.fields if f.name == name), None)
    return current


def feed_inputs(feeds: list[Feed]) -> Derived:
    derived = Derived([], [])
    for feed in feeds:
        add_input(derived, feed.name, feed.type)
    return derived
