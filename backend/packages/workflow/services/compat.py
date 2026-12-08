from datetime import datetime

from pydantic import BaseModel, ConfigDict, JsonValue, computed_field

from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.versions import VersionRecord
from backend.packages.workflow.library.catalog import LibraryItem
from backend.packages.workflow.library.code.parse import CodeParse


class PortOut(Port):
    model_config = ConfigDict(extra="ignore")

    @computed_field
    @property
    def required(self) -> bool:
        return self.default is None


def port_out(port: Port) -> PortOut:
    return PortOut(name=port.name, type=port.type, default=port.default)


def ports_out(ports: list[Port]) -> list[PortOut]:
    return [port_out(port) for port in ports]


class LibraryItemOut(BaseModel):
    id: str
    description: str
    settings_schema: dict[str, JsonValue]
    example_settings: dict[str, JsonValue]
    example_inputs: list[PortOut]
    example_outputs: list[PortOut]


def library_item_out(item: LibraryItem) -> LibraryItemOut:
    return LibraryItemOut(
        id=item.id,
        description=item.description,
        settings_schema=item.settings_schema,
        example_settings=item.example_settings,
        example_inputs=ports_out(item.example_inputs),
        example_outputs=ports_out(item.example_outputs),
    )


class CodeParseOut(BaseModel):
    function: str | None
    inputs: list[PortOut]
    outputs: list[PortOut]
    object_result: bool
    problems: list[str]


def code_parse_out(parsed: CodeParse) -> CodeParseOut:
    return CodeParseOut(
        function=parsed.function,
        inputs=ports_out(parsed.inputs),
        outputs=ports_out(parsed.outputs),
        object_result=parsed.object_result,
        problems=parsed.problems,
    )


class VersionOut(BaseModel):
    workflow_id: str
    version: int
    workflow: JsonValue
    created_at: datetime


def _with_required(ports: JsonValue) -> JsonValue:
    if not isinstance(ports, list):
        return ports
    return [
        {**port, "required": port.get("default") is None} if isinstance(port, dict) else port
        for port in ports
    ]


def _node_out(node: JsonValue) -> JsonValue:
    if not isinstance(node, dict):
        return node
    found = dict(node)
    for key in ("inputs", "outputs"):
        found[key] = _with_required(node.get(key))
    settings = node.get("settings")
    if isinstance(settings, dict):
        kept = dict(settings)
        if "inputs" in kept:
            kept["inputs"] = _with_required(kept["inputs"])
        if node.get("type") == "agent":
            kept["prompt_base"] = None
        found["settings"] = kept
    return found


def workflow_out(workflow: Workflow) -> JsonValue:
    document = workflow.model_dump(mode="json")
    document["nodes"] = [_node_out(node) for node in document["nodes"]]
    return document


def version_out(record: VersionRecord, workflow: Workflow) -> VersionOut:
    return VersionOut(
        workflow_id=record.workflow_id,
        version=record.version,
        workflow=workflow_out(workflow),
        created_at=record.created_at,
    )
