from pydantic import BaseModel, ConfigDict, Field, JsonValue

from backend.packages.workflow.domain.types import IDENTIFIER, ValueType, ensure_unique_names


class Loose(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Port(Loose):
    name: str = Field(pattern=IDENTIFIER)
    type: ValueType
    required: bool = True
    default: JsonValue | None = None


def unique_port_names(ports: list[Port]) -> None:
    ensure_unique_names([port.name for port in ports], "port")
