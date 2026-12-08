from collections.abc import Callable
from dataclasses import dataclass

from pydantic import JsonValue

from backend.packages.workflow.domain.catalogs import Catalogs
from backend.packages.workflow.domain.cron import cron_problem
from backend.packages.workflow.domain.derived import Derived, Feed, feed_inputs
from backend.packages.workflow.domain.names import node_data_name
from backend.packages.workflow.domain.nodes import (
    AgentNode,
    EndNode,
    FunctionNode,
    HumanNode,
    Node,
    NodeType,
    ScheduleMethod,
    StartNode,
    WorkflowNode,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.schedule import schedule_cron, zone_named
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.types import TextType
from backend.packages.workflow.domain.values import check_value

Base = tuple[Derived, list[str]] | Problem
PortsRule = Callable[[Node, Resolver, list[Feed]], Base]
SettingsRule = Callable[[Node, Catalogs | None], list[Problem]]


@dataclass(frozen=True)
class Kind:
    ports: PortsRule
    checks: SettingsRule
    open: bool


def _as[N: Node](node: Node, kind: type[N]) -> N:
    if not isinstance(node, kind):
        raise TypeError(f"expected a {kind.__name__}, got {type(node).__name__}")
    return node


def _bad(
    node: Node, message: str, field: tuple[str | int, ...], port: str | None = None
) -> Problem:
    return Problem("settings_invalid", message, node=node.id, port=port, field=field)


def _start_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    del resolver, feeds
    node = _as(node, StartNode)
    return Derived([], [Port(name=p.name, type=p.type) for p in node.settings.inputs]), []


def _start_checks(node: Node, catalogs: Catalogs | None) -> list[Problem]:
    del catalogs
    node = _as(node, StartNode)
    found: list[Problem] = []
    inputs = ("settings", "inputs")
    for index, port in enumerate(node.settings.inputs):
        if port.default is not None:
            field = (*inputs, index, "default")
            found += [_bad(node, m, field, port.name) for m in check_value(port.type, port.default)]
    method = node.settings.method
    if isinstance(method, ScheduleMethod):
        found += _schedule_checks(node, method)
    return found


def _schedule_checks(node: StartNode, method: ScheduleMethod) -> list[Problem]:
    found: list[Problem] = []
    if zone_named(method.timezone) is None:
        msg = f"The time zone {method.timezone} does not exist."
        found.append(_bad(node, msg, ("settings", "method", "timezone")))
    cron, _ = schedule_cron(method)
    message = cron_problem(cron)
    if message is not None:
        found.append(_bad(node, message, ("settings", "method", "cron")))
    for index, port in enumerate(node.settings.inputs):
        if port.default is None:
            field = ("settings", "inputs", index, "default")
            msg = "A scheduled workflow needs a default for this input."
            found.append(Problem("missing_input", msg, node.id, port.name, None, field, "missing"))
    return found


def _end_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    del resolver
    _as(node, EndNode)
    derived = feed_inputs(feeds)
    derived.outputs = [Port(name=p.name, type=p.type) for p in derived.inputs]
    return derived, []


def _agent_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    del resolver
    node = _as(node, AgentNode)
    s = node.settings
    outputs = [Port(name=f.name, type=f.type) for f in s.output_fields]
    outputs = outputs or [Port(name=node_data_name(node), type=TextType())]
    derived = feed_inputs(feeds)
    derived.outputs = outputs
    return derived, [s.system_prompt, s.user_prompt]


def _agent_checks(node: Node, catalogs: Catalogs | None) -> list[Problem]:
    node = _as(node, AgentNode)
    s = node.settings
    found: list[Problem] = []
    if s.role == "decision" and not s.output_fields:
        msg = "The decision role needs output fields."
        found.append(
            Problem(
                "decision_needs_outputs", msg, node=node.id, field=("settings", "output_fields")
            )
        )
    if catalogs is None:
        return found
    if s.role not in catalogs.roles:
        found.append(_bad(node, f"The role {s.role} does not exist.", ("settings", "role")))
    elif s.role in catalogs.hidden_roles:
        msg = f"The role {s.role} is not for Agent nodes."
        found.append(_bad(node, msg, ("settings", "role")))
    for index, skill in enumerate(s.skills):
        if skill not in catalogs.skills:
            msg = f"The skill {skill} does not exist."
            found.append(_bad(node, msg, ("settings", "skills", index)))
    return found


def _human_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    del resolver
    node = _as(node, HumanNode)
    s = node.settings
    derived = feed_inputs(feeds)
    reviewed = [Port(name=p.name, type=p.type) for p in derived.inputs]
    asked = [Port(name=q.name, type=q.type) for q in s.questions]
    derived.outputs = reviewed + asked
    for port in reviewed:
        if any(port.name == q.name for q in asked):
            derived.conflicts.append(f"question {port.name} has the name of an input")
    return derived, [s.message]


def _function_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    node = _as(node, FunctionNode)
    item = node.settings.item
    settings: dict[str, JsonValue] = node.settings.settings
    wired = {feed.name: feed.type for feed in feeds}
    typed = [name for name in node.fixed if name not in wired]
    sig = resolver.function(item, settings, wired, typed)
    if sig is None:
        return Problem("unknown_function", f"Library item {item} was not found.", node=node.id)
    return Derived(list(sig.inputs), list(sig.outputs), list(sig.problems)), []


def _workflow_ports(node: Node, resolver: Resolver, feeds: list[Feed]) -> Base:
    del feeds
    node = _as(node, WorkflowNode)
    workflow_id, version = node.settings.workflow_id, node.settings.version
    sig = resolver.workflow(workflow_id, version)
    if sig is None:
        msg = f"Workflow {workflow_id} version {version} was not found."
        return Problem("unknown_workflow", msg, node=node.id)
    return Derived(list(sig.inputs), list(sig.outputs)), []


def _no_checks(node: Node, catalogs: Catalogs | None) -> list[Problem]:
    del node, catalogs
    return []


KINDS: dict[NodeType, Kind] = {
    "start": Kind(_start_ports, _start_checks, open=False),
    "end": Kind(_end_ports, _no_checks, open=True),
    "agent": Kind(_agent_ports, _agent_checks, open=True),
    "function": Kind(_function_ports, _no_checks, open=False),
    "human": Kind(_human_ports, _no_checks, open=True),
    "workflow": Kind(_workflow_ports, _no_checks, open=False),
}
