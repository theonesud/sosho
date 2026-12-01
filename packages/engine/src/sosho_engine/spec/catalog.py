import json
import logging
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import get_args
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError
from sosho_memory import (
    AgentRole,
    AuditLogEntry,
    ConceptNetRelation,
    MemoryBridge,
    MemoryEdge,
    MemoryNode,
    Provenance,
    WorkflowRelation,
    inject_memory_into_instructions,
)
from sosho_memory import (
    NodeKind as MemoryNodeKind,
)

from sosho_engine.errors import NodeFailedError
from sosho_engine.spec.kinds import (
    KIND_REGISTRY,
    PI_ROLES,
    SKILL_PATTERN,
    CronTrigger,
    FinishedTrigger,
    LlmNode,
    QueueLimits,
    QueueName,
    TriggerMode,
)

JsonDict = dict[str, JsonValue]
ToolRun = Callable[[JsonDict], Awaitable[JsonDict]]


class UnknownToolError(KeyError):
    pass


class ToolArgsError(ValueError):
    pass


def _args_problem(error: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in item['loc']) or '(args)'}: {item['msg']}"
        for item in error.errors()
    )


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: JsonDict
    run: ToolRun
    side_effect: bool
    idempotent: bool
    params: type[BaseModel]


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register[P: BaseModel](  # noqa: PLR0913
        self,
        name: str,
        description: str,
        params: type[P],
        run: Callable[[P], Awaitable[JsonDict]],
        *,
        idempotent: bool,
        side_effect: bool = False,
    ) -> None:
        async def call(args: JsonDict) -> JsonDict:
            try:
                checked = params.model_validate(args)
            except ValidationError as error:
                raise ToolArgsError(_args_problem(error)) from error
            return await run(checked)

        schema: JsonDict = params.model_json_schema()
        self._tools[name] = ToolSpec(
            name, description, schema, call, side_effect, idempotent, params
        )

    def get(self, name: str) -> ToolSpec:
        try:
            return self._tools[name]
        except KeyError as error:
            raise UnknownToolError(name) from error

    def names(self) -> set[str]:
        return set(self._tools)

    def by_name(self) -> Mapping[str, ToolSpec]:
        return dict(self._tools)

    def specs(self) -> list[ToolSpec]:
        return [self._tools[name] for name in sorted(self._tools)]


class EchoParams(BaseModel):
    value: JsonValue = None


class JoinParams(BaseModel):
    parts: list[str]
    separator: str = ""


async def _echo(params: EchoParams) -> JsonDict:
    return {"value": params.value}


async def _text_join(params: JoinParams) -> JsonDict:
    return {"text": params.separator.join(params.parts)}


def builtin_tools() -> ToolRegistry:
    registry = ToolRegistry()
    registry.register("echo", "Return the value unchanged.", EchoParams, _echo, idempotent=True)
    registry.register(
        "text_join", "Join text parts with a separator.", JoinParams, _text_join, idempotent=True
    )
    return registry


logger = logging.getLogger(__name__)
SKILL_FILE = "SKILL.md"


def discover_skills(skills_dir: Path) -> list[str]:
    if not skills_dir.is_dir():
        logger.warning("skills directory %s does not exist", skills_dir)
        return []
    return sorted(
        path.name
        for path in skills_dir.iterdir()
        if path.is_dir()
        and (path / SKILL_FILE).is_file()
        and SKILL_PATTERN.fullmatch(path.name) is not None
    )


def link_skills(workdir: Path, skills_dir: Path, names: list[str]) -> list[Path]:
    target = workdir / ".agents" / "skills"
    target.mkdir(parents=True, exist_ok=True)
    links: list[Path] = []
    for name in names:
        source = skills_dir / name
        if not (source / SKILL_FILE).is_file():
            raise NodeFailedError(f"skill {name} is not in {skills_dir}")
        link = target / name
        link.symlink_to(source.resolve(), target_is_directory=True)
        links.append(link)
    return links


def engine_agent_role(role_name: str) -> AgentRole:
    if role_name == "main":
        return AgentRole.COORDINATOR
    return AgentRole.SUBAGENT


async def inject_engine_memory_context(  # noqa: PLR0913
    bridge: MemoryBridge,
    *,
    project_id: str | None,
    role_name: str,
    instructions: str | None,
    task: str,
    center_kind: MemoryNodeKind | None = None,
    center_key: str | None = None,
    query_vector: Sequence[float] | None = None,
    token_budget: int | None = None,
) -> str | None:
    role = engine_agent_role(role_name)
    pack = await bridge.build_turn_context(
        role=role,
        project_id=project_id,
        task_prompt=task,
        center_kind=center_kind,
        center_key=center_key,
        query_vector=query_vector,
        token_budget=token_budget,
    )
    return inject_memory_into_instructions(instructions, pack)


class MemoryContextToolParams(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    task: str
    role_name: str = "subagent"
    project_id: str | None = None
    center_kind: MemoryNodeKind | None = None
    center_key: str | None = None
    query_vector: list[float] | None = None
    token_budget: int | None = Field(default=None, ge=1)


class MemoryExpandToolParams(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    center_kind: MemoryNodeKind
    center_key: str = Field(min_length=1)
    hops: int = Field(default=2, ge=1, le=4)
    max_paths: int = Field(default=5, ge=0)
    project_id: str | None = None


class MemoryWriteNodeToolParams(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    kind: MemoryNodeKind
    key: str = Field(min_length=1, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_:-]*$")
    label: str = Field(min_length=1)
    content: str
    embedding: list[float] | None = None
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)
    agent_id: str = Field(default="engine", min_length=1)
    role_name: str = "subagent"
    session_id: str | None = None
    transaction_id: str | None = None
    project_id: str | None = None
    valid_from: datetime | None = None
    valid_to: datetime | None = None


class MemoryWriteEdgeToolParams(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    relation: ConceptNetRelation | WorkflowRelation
    source_kind: MemoryNodeKind
    source_key: str = Field(min_length=1)
    target_kind: MemoryNodeKind
    target_key: str = Field(min_length=1)
    weight: float = Field(default=1.0, gt=0.0)
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)
    agent_id: str = Field(default="engine", min_length=1)
    role_name: str = "subagent"
    session_id: str | None = None
    transaction_id: str | None = None
    project_id: str | None = None
    valid_from: datetime | None = None
    valid_to: datetime | None = None


class MemoryAuditToolParams(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    session_id: str | None = None
    transaction_id: str | None = None
    project_id: str | None = None


def _build_provenance(
    params: MemoryWriteNodeToolParams | MemoryWriteEdgeToolParams,
    session_id: str,
    now: datetime,
) -> Provenance:
    return Provenance(
        valid_from=params.valid_from if params.valid_from is not None else now,
        valid_to=params.valid_to,
        confidence=params.confidence,
        agent_id=params.agent_id,
        agent_role=engine_agent_role(params.role_name),
        session_id=session_id,
        timestamp=now,
    )


def _serialize_audit_entries(entries: Sequence[AuditLogEntry]) -> list[JsonValue]:
    serialized: list[JsonValue] = []
    for entry in entries:
        payload: JsonDict = entry.model_dump(mode="json")
        serialized.append(payload)
    return serialized


async def _run_context_tool(
    bridge: MemoryBridge,
    default_project_id: str | None,
    params: MemoryContextToolParams,
) -> JsonDict:
    target_project = params.project_id if params.project_id is not None else default_project_id
    pack = await bridge.build_turn_context(
        role=engine_agent_role(params.role_name),
        project_id=target_project,
        task_prompt=params.task,
        center_kind=params.center_kind,
        center_key=params.center_key,
        query_vector=params.query_vector,
        token_budget=params.token_budget,
    )
    return pack.model_dump(mode="json")


async def _run_expand_tool(
    bridge: MemoryBridge,
    default_project_id: str | None,
    params: MemoryExpandToolParams,
) -> JsonDict:
    target_project = params.project_id if params.project_id is not None else default_project_id
    expansion = await bridge.expand_for_pi(
        project_id=target_project,
        center_kind=params.center_kind,
        center_key=params.center_key,
        hops=params.hops,
        max_paths=params.max_paths,
    )
    return expansion.model_dump(mode="json")


async def _run_write_node_tool(
    bridge: MemoryBridge,
    default_project_id: str | None,
    default_session_id: str,
    params: MemoryWriteNodeToolParams,
) -> JsonDict:
    now = datetime.now(UTC)
    target_project = params.project_id if params.project_id is not None else default_project_id
    session_id = params.session_id if params.session_id is not None else default_session_id
    transaction_id = (
        params.transaction_id if params.transaction_id is not None else f"tx-{uuid4().hex}"
    )
    provenance = _build_provenance(params, session_id, now)
    node = MemoryNode(
        kind=params.kind,
        key=params.key,
        label=params.label,
        content=params.content,
        embedding=tuple(params.embedding) if params.embedding is not None else None,
        provenance=provenance,
    )
    entries = await bridge.record_task_outcome(
        project_id=target_project,
        agent_id=params.agent_id,
        agent_role=provenance.agent_role,
        session_id=session_id,
        transaction_id=transaction_id,
        timestamp=now,
        nodes=(node,),
    )
    return {
        "transaction_id": transaction_id,
        "node_kind": node.kind.value,
        "node_key": node.key,
        "audit_entries": _serialize_audit_entries(entries),
    }


async def _run_write_edge_tool(
    bridge: MemoryBridge,
    default_project_id: str | None,
    default_session_id: str,
    params: MemoryWriteEdgeToolParams,
) -> JsonDict:
    now = datetime.now(UTC)
    target_project = params.project_id if params.project_id is not None else default_project_id
    session_id = params.session_id if params.session_id is not None else default_session_id
    transaction_id = (
        params.transaction_id if params.transaction_id is not None else f"tx-{uuid4().hex}"
    )
    provenance = _build_provenance(params, session_id, now)
    edge = MemoryEdge(
        relation=params.relation,
        source_kind=params.source_kind,
        source_key=params.source_key,
        target_kind=params.target_kind,
        target_key=params.target_key,
        weight=params.weight,
        provenance=provenance,
    )
    entries = await bridge.record_task_outcome(
        project_id=target_project,
        agent_id=params.agent_id,
        agent_role=provenance.agent_role,
        session_id=session_id,
        transaction_id=transaction_id,
        timestamp=now,
        edges=(edge,),
    )
    return {
        "transaction_id": transaction_id,
        "relation": edge.relation.value,
        "source": f"{edge.source_kind.value}:{edge.source_key}",
        "target": f"{edge.target_kind.value}:{edge.target_key}",
        "audit_entries": _serialize_audit_entries(entries),
    }


async def _run_audit_tool(
    bridge: MemoryBridge,
    default_project_id: str | None,
    params: MemoryAuditToolParams,
) -> JsonDict:
    target_project = params.project_id if params.project_id is not None else default_project_id
    report = await bridge.export_audit_for_pi(
        project_id=target_project,
        session_id=params.session_id,
        transaction_id=params.transaction_id,
    )
    return {"report": report}


def register_memory_tools(
    registry: ToolRegistry,
    bridge: MemoryBridge,
    *,
    project_id: str | None,
    default_session_id: str,
) -> None:
    async def handle_context(params: MemoryContextToolParams) -> JsonDict:
        return await _run_context_tool(bridge, project_id, params)

    async def handle_expand(params: MemoryExpandToolParams) -> JsonDict:
        return await _run_expand_tool(bridge, project_id, params)

    async def handle_write_node(params: MemoryWriteNodeToolParams) -> JsonDict:
        return await _run_write_node_tool(bridge, project_id, default_session_id, params)

    async def handle_write_edge(params: MemoryWriteEdgeToolParams) -> JsonDict:
        return await _run_write_edge_tool(bridge, project_id, default_session_id, params)

    async def handle_audit(params: MemoryAuditToolParams) -> JsonDict:
        return await _run_audit_tool(bridge, project_id, params)

    registry.register(
        "memory_context",
        "Build a budgeted memory context pack for a task.",
        MemoryContextToolParams,
        handle_context,
        idempotent=True,
    )
    registry.register(
        "memory_expand",
        "Expand the memory graph around a center node.",
        MemoryExpandToolParams,
        handle_expand,
        idempotent=True,
    )
    registry.register(
        "memory_write_node",
        "Write a memory node with provenance and audit logging.",
        MemoryWriteNodeToolParams,
        handle_write_node,
        idempotent=False,
        side_effect=True,
    )
    registry.register(
        "memory_write_edge",
        "Write a memory edge with provenance and audit logging.",
        MemoryWriteEdgeToolParams,
        handle_write_edge,
        idempotent=False,
        side_effect=True,
    )
    registry.register(
        "memory_audit",
        "Export the memory audit log report.",
        MemoryAuditToolParams,
        handle_audit,
        idempotent=True,
    )


class KindEntry(BaseModel):
    kind: str
    title: str
    description: str
    json_schema: JsonDict
    queue: bool
    retry: bool
    timeout: bool
    outputs: list[str]


class ToolEntry(BaseModel):
    name: str
    description: str
    side_effect: bool
    idempotent: bool
    json_schema: JsonDict


class RoleDefaults(BaseModel):
    temperature: float | None
    max_tokens: int | None
    timeout_seconds: float | None


def _load_role_defaults() -> dict[str, RoleDefaults]:
    path = Path(__file__).with_name("role_defaults.json")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {name: RoleDefaults.model_validate(value) for name, value in data.items()}


ROLE_DEFAULTS = _load_role_defaults()


def apply_role_defaults(node: LlmNode, direct_roles: Collection[str]) -> LlmNode:
    defaults = ROLE_DEFAULTS.get(node.role)
    if defaults is None:
        return node
    update: dict[str, float | int] = {}
    if node.timeout_seconds is None and defaults.timeout_seconds is not None:
        update["timeout_seconds"] = defaults.timeout_seconds
    if node.role in direct_roles:
        if node.temperature is None and defaults.temperature is not None:
            update["temperature"] = defaults.temperature
        if node.max_tokens is None and defaults.max_tokens is not None:
            update["max_tokens"] = defaults.max_tokens
    return node.model_copy(update=update)


class Catalog(BaseModel):
    kinds: list[KindEntry]
    tools: list[ToolEntry]
    queues: dict[QueueName, QueueLimits]
    skills: list[str]
    pi_roles: list[str]
    role_defaults: dict[str, RoleDefaults]
    direct_roles: list[str]


KIND_OUTPUTS: dict[str, list[str]] = {
    "trigger": [],
    "llm": ["text", "role", "data"],
    "agent": [
        "text",
        "truncated",
        "role",
        "usage",
        "tool_calls",
        "duration_ms",
        "workdir",
        "skills",
    ],
    "tool": [],
    "router": ["branch"],
    "map": ["results", "count"],
    "join": ["inputs", "dead"],
    "human": ["action", "value", "branch", "timed_out"],
    "subworkflow": ["output", "status"],
    "wait": ["waited"],
}


def _trigger_schema() -> JsonDict:
    schema: JsonDict = CronTrigger.model_json_schema()
    other: JsonDict = FinishedTrigger.model_json_schema()
    properties: JsonDict = {}
    for variant in (schema, other):
        found = variant["properties"]
        if isinstance(found, dict):
            properties.update(found)
    properties["mode"] = {
        "default": "manual",
        "enum": list(get_args(TriggerMode)),
        "title": "Mode",
        "type": "string",
    }
    return {
        **schema,
        "properties": properties,
        "required": ["id"],
        "title": "TriggerNode",
    }


def _kind_schema(kind: str, model: type[BaseModel]) -> JsonDict:
    if kind == "trigger":
        return _trigger_schema()
    return model.model_json_schema()


def _kind_entries() -> tuple[KindEntry, ...]:
    return tuple(
        KindEntry(
            kind=kind,
            title=row.title,
            description=row.description,
            json_schema=_kind_schema(kind, row.model),
            queue=row.queue,
            retry=row.retry_allowed,
            timeout=row.timeout_allowed,
            outputs=KIND_OUTPUTS[kind],
        )
        for kind, row in KIND_REGISTRY.items()
    )


KIND_ENTRIES = _kind_entries()


def build_catalog(
    tools: ToolRegistry,
    skills: list[str],
    queues: Mapping[QueueName, QueueLimits],
    direct_roles: Collection[str],
) -> Catalog:
    entries = [
        ToolEntry(
            name=spec.name,
            description=spec.description,
            side_effect=spec.side_effect,
            idempotent=spec.idempotent,
            json_schema=spec.schema,
        )
        for spec in tools.specs()
    ]
    return Catalog(
        kinds=list(KIND_ENTRIES),
        tools=entries,
        queues=dict(queues),
        skills=skills,
        pi_roles=sorted(PI_ROLES),
        role_defaults=dict(ROLE_DEFAULTS),
        direct_roles=sorted(direct_roles),
    )
