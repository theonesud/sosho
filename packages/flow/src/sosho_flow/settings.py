from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, JsonValue, model_validator

from sosho_flow.value_types import IDENTIFIER, NamedType, ValueType, ensure_unique_names


class Loose(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Port(Loose):
    name: str = Field(pattern=IDENTIFIER)
    type: ValueType
    required: bool = True
    default: JsonValue | None = None


def unique_port_names(ports: list[Port]) -> None:
    ensure_unique_names([port.name for port in ports], "port")


class ManualMethod(Loose):
    kind: Literal["manual"] = "manual"


class WebhookMethod(Loose):
    kind: Literal["webhook"] = "webhook"
    path: str = Field(pattern=IDENTIFIER)


class ScheduleMethod(Loose):
    kind: Literal["schedule"] = "schedule"
    cron: str = Field(min_length=1)
    values: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])


StartMethod = Annotated[ManualMethod | WebhookMethod | ScheduleMethod, Field(discriminator="kind")]


class StartSettings(Loose):
    inputs: list[Port] = Field(default_factory=list[Port])
    method: StartMethod = Field(default_factory=ManualMethod)

    @model_validator(mode="after")
    def _unique(self) -> Self:
        unique_port_names(self.inputs)
        return self


class EndSettings(Loose):
    outputs: list[NamedType] = Field(default_factory=list[NamedType])

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ensure_unique_names([o.name for o in self.outputs], "workflow output")
        return self


class AgentSettings(Loose):
    role: str = Field(min_length=1)
    system_prompt: str = ""
    prompt_base: str | None = None
    user_prompt: str = ""
    skills: list[str] = Field(default_factory=list[str])
    tools: list[str] = Field(default_factory=list[str])
    output_fields: list[NamedType] = Field(default_factory=list[NamedType])

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ensure_unique_names([f.name for f in self.output_fields], "output field")
        return self


class FunctionSettings(Loose):
    item: str = Field(min_length=1)
    settings: dict[str, JsonValue] = Field(default_factory=dict[str, JsonValue])


class HumanField(NamedType):
    prefill: str | None = Field(default=None, pattern=IDENTIFIER)


class HumanSettings(Loose):
    message: str = ""
    fields: list[HumanField] = Field(default_factory=list[HumanField])
    allow_reject: bool = False

    @model_validator(mode="after")
    def _unique(self) -> Self:
        ensure_unique_names([f.name for f in self.fields], "form field")
        return self


class WorkflowSettings(Loose):
    workflow_id: str = Field(min_length=1)
    version: int = Field(ge=1)
