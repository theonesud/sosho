from collections import defaultdict
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter
from pydantic import ValidationError

from sosho_engine.spec.catalog import ToolSpec
from sosho_engine.spec.kinds import (
    DEFAULT_DIRECT_ROLES,
    PI_ROLES,
    QUEUE_KINDS,
    RETRY_KINDS,
    TIMEOUT_KINDS,
    AgentNode,
    CronTrigger,
    FinishedTrigger,
    HumanNode,
    LlmNode,
    MapNode,
    Node,
    QueueName,
    RetryPolicy,
    RouterNode,
    SkillNode,
    SubworkflowNode,
    ToolNode,
    TriggerNode,
    is_host_node,
)
from sosho_engine.spec.models import (
    Issue,
    Policy,
    Workflow,
    WorkflowDraft,
    draft_to_workflow,
    meet_allowed,
)
from sosho_engine.spec.templating import (
    NODE_REF,
    PLACEHOLDER,
    ROOTS,
    adjacency,
    has_cycle,
    incoming_edges,
    reachable,
    referenced_nodes,
    template_paths,
    template_references,
)


def check_cron(node: CronTrigger) -> list[Issue]:
    issues: list[Issue] = []
    if not croniter.is_valid(node.cron, second_at_beginning=True):
        issues.append(Issue("bad_cron", f"cron string {node.cron} is not valid", node.id))
    if node.cron_timezone:
        try:
            ZoneInfo(node.cron_timezone)
        except (ZoneInfoNotFoundError, ModuleNotFoundError, ValueError):
            issues.append(
                Issue("bad_timezone", f"time zone {node.cron_timezone} is unknown", node.id)
            )
    return issues


def check_cron_triggers(spec: Workflow) -> list[Issue]:
    return [
        issue for node in spec.nodes if isinstance(node, CronTrigger) for issue in check_cron(node)
    ]


def check_retry(spec: Workflow) -> list[Issue]:
    return [
        Issue("retry_kind", f"a {node.kind} node has no retry", node.id)
        for node in spec.nodes
        if node.kind not in RETRY_KINDS and node.retry != RetryPolicy()
    ]


def check_loop_exits(spec: Workflow) -> list[Issue]:
    nodes = spec.node_map()
    issues: list[Issue] = []
    for edge in spec.edges:
        source = nodes.get(edge.source)
        if not edge.loop or edge.on_limit != "exit" or edge.when is None:
            continue
        others: list[str] = []
        if isinstance(source, RouterNode):
            others = [branch.name for branch in source.branches if branch.name != edge.when]
        elif isinstance(source, HumanNode):
            others = [action for action in source.actions if action != edge.when]
        else:
            continue
        if not others:
            issues.append(
                Issue(
                    "loop_no_exit",
                    f"{edge.source} needs another branch to exit the loop",
                    source.id,
                )
            )
    return issues


def _upstream(spec: Workflow, node_id: str) -> set[str]:
    reverse: dict[str, list[str]] = defaultdict(list)
    for edge in spec.edges:
        reverse[edge.target].append(edge.source)
    return reachable(reverse.get(node_id, []), reverse)


def _path_issues(node_id: str, path: str, known: set[str], upstream: set[str]) -> list[Issue]:
    if path.split(".", maxsplit=1)[0] not in ROOTS:
        return [
            Issue(
                "bad_condition_path", f"path {path} must start with input, nodes, or loop", node_id
            )
        ]
    refs = referenced_nodes([path]) if NODE_REF.match(path) else set[str]()
    return [
        Issue("unknown_reference", f"condition uses unknown node {ref}", node_id)
        for ref in sorted(refs - known)
    ]


def _upstream_issues(
    node_id: str, refs: set[str], known: set[str], upstream: set[str]
) -> list[Issue]:
    return [
        Issue("not_upstream", f"condition uses node {ref}, which is not upstream", node_id)
        for ref in sorted(refs)
        if ref in known and ref not in upstream
    ]


def check_conditions(spec: Workflow) -> list[Issue]:
    known = {node.id for node in spec.nodes}
    issues: list[Issue] = []
    for node in spec.nodes:
        if not isinstance(node, RouterNode):
            continue
        upstream = _upstream(spec, node.id)
        for branch in node.branches:
            condition = branch.when
            issues.extend(_path_issues(node.id, condition.path, known, upstream))
            refs = referenced_nodes([condition.path]) | referenced_nodes(
                template_paths(condition.value)
            )
            issues.extend(_upstream_issues(node.id, refs, known, upstream))
    return issues


BRANCH_KINDS = frozenset({"router", "human"})


class SpecInvalidError(ValueError):
    def __init__(self, issues: list[Issue]) -> None:
        super().__init__("; ".join(f"{issue.code}: {issue.message}" for issue in issues))
        self.issues = issues


Check = Callable[[Workflow], list[Issue]]


def _check_ids(spec: Workflow) -> list[Issue]:
    seen: set[str] = set()
    issues: list[Issue] = []
    for node in spec.nodes:
        if node.id in seen:
            issues.append(Issue("duplicate_node", f"node id {node.id} is used twice", node.id))
        seen.add(node.id)
    entry = spec.node_map().get(spec.entry)
    if entry is None:
        issues.append(Issue("unknown_entry", f"entry {spec.entry} is not a node"))
    elif not isinstance(entry, TriggerNode):
        issues.append(Issue("entry_not_trigger", "entry must be a trigger node", spec.entry))
    return issues


def _check_edges(spec: Workflow) -> list[Issue]:
    nodes = spec.node_map()
    issues: list[Issue] = []
    seen: set[tuple[str, str]] = set()
    for edge in spec.edges:
        if (edge.source, edge.target) in seen:
            issues.append(
                Issue(
                    "duplicate_edge",
                    f"edge {edge.source} to {edge.target} is used twice",
                    edge.source,
                )
            )
        seen.add((edge.source, edge.target))
        issues.extend(
            Issue("dangling_edge", f"edge uses unknown node {end}", end)
            for end in (edge.source, edge.target)
            if end not in nodes
        )
        if edge.loop and edge.max_iterations is None:
            issues.append(Issue("loop_unbounded", "a loop edge needs max_iterations", edge.source))
        if not edge.loop and edge.max_iterations is not None:
            issues.append(Issue("loop_flag", "max_iterations needs loop=true", edge.source))
        if edge.target in nodes and isinstance(nodes[edge.target], TriggerNode):
            issues.append(Issue("trigger_input", "a trigger has no input edge", edge.target))
    return issues


def _branch_names(node: Node) -> set[str]:
    if isinstance(node, RouterNode):
        return {branch.name for branch in node.branches}
    if isinstance(node, HumanNode):
        return set(node.actions)
    return set()


def _duplicates(names: list[str]) -> list[str]:
    return sorted({name for name in names if names.count(name) > 1})


def _check_names(spec: Workflow) -> list[Issue]:
    issues: list[Issue] = []
    for node in spec.nodes:
        if isinstance(node, RouterNode):
            issues.extend(
                Issue("duplicate_branch", f"branch {name} is used twice", node.id)
                for name in _duplicates([branch.name for branch in node.branches])
            )
        if isinstance(node, HumanNode):
            issues.extend(
                Issue("duplicate_action", f"action {name} is used twice", node.id)
                for name in _duplicates(list(node.actions))
            )
        if isinstance(node, AgentNode):
            issues.extend(
                Issue("duplicate_skill", f"skill {name} is used twice", node.id)
                for name in _duplicates(node.skills)
            )
    return issues


def _check_branches(spec: Workflow) -> list[Issue]:
    nodes = spec.node_map()
    issues: list[Issue] = []
    for edge in spec.edges:
        source = nodes.get(edge.source)
        if edge.when is None or source is None:
            continue
        if source.kind not in BRANCH_KINDS:
            issues.append(Issue("when_source", "only router and human edges use when", source.id))
        elif edge.when not in _branch_names(source):
            issues.append(Issue("unknown_branch", f"branch {edge.when} is not defined", source.id))
    issues.extend(
        Issue("unknown_default", "default must name a branch", node.id)
        for node in spec.nodes
        if isinstance(node, RouterNode) and node.default not in (None, *_branch_names(node))
    )
    return issues


def _check_cycles(spec: Workflow) -> list[Issue]:
    ids = [node.id for node in spec.nodes]
    plain = adjacency(spec.edges, include_loops=False)
    if has_cycle(ids, plain):
        return [Issue("cycle", "a cycle needs a loop edge with max_iterations")]
    return [
        Issue("loop_not_back", "a loop edge must point back", edge.source)
        for edge in spec.edges
        if edge.loop and edge.source not in reachable([edge.target], plain)
    ]


def _check_reachable(spec: Workflow) -> list[Issue]:
    starts = [node.id for node in spec.nodes if isinstance(node, TriggerNode)]
    seen = reachable(starts, adjacency(spec.edges, include_loops=True))
    return [
        Issue("unreachable", f"node {node.id} has no path from a trigger", node.id)
        for node in spec.nodes
        if node.id not in seen
    ]


def _check_joins(spec: Workflow) -> list[Issue]:
    incoming = incoming_edges(spec.edges, include_loops=False)
    issues: list[Issue] = []
    for node in spec.nodes:
        count = len(incoming.get(node.id, []))
        if node.kind == "join" and count < 2:
            issues.append(Issue("join_inputs", "a join needs two or more input edges", node.id))
        if node.kind != "join" and count > 1:
            issues.append(Issue("missing_join", "several input edges need a join node", node.id))
    return issues


def _check_queues(spec: Workflow, direct_roles: Collection[str]) -> list[Issue]:
    issues: list[Issue] = []
    for node in spec.nodes:
        on_host = is_host_node(node, direct_roles)
        if node.queue is not None and node.kind not in QUEUE_KINDS:
            issues.append(Issue("queue_kind", f"a {node.kind} node has no queue", node.id))
        if on_host and node.queue not in (None, QueueName.HOST):
            issues.append(
                Issue("host_queue", f"a {node.kind} node runs only on queue host", node.id)
            )
        if not on_host and node.queue == QueueName.HOST:
            issues.append(Issue("host_queue", f"a {node.kind} node cannot use queue host", node.id))
    return issues


def _check_thinking(spec: Workflow, direct_roles: Collection[str]) -> list[Issue]:
    return [
        Issue("thinking_direct", "a direct llm node has no thinking level", node.id)
        for node in spec.nodes
        if isinstance(node, LlmNode)
        and node.thinking is not None
        and not is_host_node(node, direct_roles)
    ]


def _check_timeouts(spec: Workflow) -> list[Issue]:
    return [
        Issue("timeout_kind", f"a {node.kind} node has no timeout", node.id)
        for node in spec.nodes
        if node.timeout_seconds is not None and node.kind not in TIMEOUT_KINDS
    ]


def _node_tools(node: Node) -> list[str]:
    if isinstance(node, ToolNode):
        return [node.tool]
    return []


def _node_skills(node: Node) -> list[str]:
    if isinstance(node, SkillNode):
        return [node.skill]
    if isinstance(node, AgentNode):
        return list(node.skills)
    return []


def _check_roles(spec: Workflow) -> list[Issue]:
    return [
        Issue("role_unsupported", f"role {node.role} cannot run a pi session", node.id)
        for node in spec.nodes
        if isinstance(node, (AgentNode, SkillNode)) and node.role not in PI_ROLES
    ]


def _effective(own: Policy, inherited: Policy | None) -> Policy:
    if inherited is None:
        return own
    return own.model_copy(
        update={
            "allowed_kinds": meet_allowed(own.allowed_kinds, inherited.allowed_kinds),
            "allowed_tools": meet_allowed(own.allowed_tools, inherited.allowed_tools),
            "allowed_skills": meet_allowed(own.allowed_skills, inherited.allowed_skills),
        }
    )


def check_policy(spec: Workflow, inherited: Policy | None = None) -> list[Issue]:
    policy = _effective(spec.policy, inherited)
    issues: list[Issue] = []
    for node in spec.nodes:
        if policy.allowed_kinds is not None and node.kind not in policy.allowed_kinds:
            issues.append(Issue("kind_denied", f"policy denies {node.kind} nodes", node.id))
        issues.extend(
            Issue("tool_denied", f"policy denies tool {tool}", node.id)
            for tool in _node_tools(node)
            if policy.allowed_tools is not None and tool not in policy.allowed_tools
        )
        issues.extend(
            Issue("skill_denied", f"policy denies skill {skill}", node.id)
            for skill in _node_skills(node)
            if policy.allowed_skills is not None and skill not in policy.allowed_skills
        )
    return issues


def _check_triggers(spec: Workflow) -> list[Issue]:
    return [
        Issue("finished_self", "a workflow cannot start from its own end", node.id)
        for node in spec.nodes
        if isinstance(node, FinishedTrigger) and node.source_workflow_id == spec.id
    ]


def _check_refs(spec: Workflow) -> list[Issue]:
    ids = {node.id for node in spec.nodes}
    issues: list[Issue] = []
    for node in spec.nodes:
        for ref in template_references(node):
            if not ref.valid:
                issues.append(
                    Issue(
                        "bad_template_path",
                        f"template path {ref.path} must start with input, nodes.<id>, or loop",
                        node.id,
                    )
                )
            elif ref.node is not None and ref.node not in ids:
                issues.append(
                    Issue("unknown_reference", f"template uses unknown node {ref.node}", node.id)
                )
        if isinstance(node, (MapNode, SubworkflowNode)) and node.workflow_id == spec.id:
            issues.append(Issue("self_reference", "a node cannot run its own workflow", node.id))
    return issues


def _check_template_upstream(spec: Workflow) -> list[Issue]:
    known = {node.id for node in spec.nodes}
    plain: dict[str, list[str]] = defaultdict(list)
    for edge in spec.edges:
        if not edge.loop:
            plain[edge.target].append(edge.source)
    issues: list[Issue] = []
    for node in spec.nodes:
        upstream = reachable(plain.get(node.id, []), plain)
        refs = {ref.node for ref in template_references(node)} - {None}
        issues.extend(
            Issue("not_upstream", f"template uses node {ref}, which is not upstream", node.id)
            for ref in sorted(str(ref) for ref in refs)
            if ref in known and ref not in upstream
        )
    return issues


CHECKS: tuple[Check, ...] = (
    _check_ids,
    _check_edges,
    _check_names,
    _check_branches,
    _check_timeouts,
    check_policy,
    _check_roles,
    _check_refs,
    _check_triggers,
    check_cron_triggers,
    check_retry,
    check_loop_exits,
)
GRAPH_CHECKS: tuple[Check, ...] = (
    _check_cycles,
    _check_reachable,
    _check_joins,
    check_conditions,
    _check_template_upstream,
)


@dataclass(frozen=True)
class CheckEnv:
    tools: Mapping[str, ToolSpec] | None = None
    skills: Collection[str] | None = None
    direct_roles: Collection[str] = DEFAULT_DIRECT_ROLES
    children: Mapping[tuple[str, int], Workflow] | None = None


NO_ENV = CheckEnv()


@dataclass(frozen=True)
class Checked:
    workflow: Workflow
    issues: tuple[Issue, ...] = field(default=())

    def require(self) -> Workflow:
        if self.issues:
            raise SpecInvalidError(list(self.issues))
        return self.workflow


def _templated(value: object) -> bool:
    return isinstance(value, str) and PLACEHOLDER.search(value) is not None


def _location(loc: tuple[int | str, ...]) -> str:
    return ".".join(str(part) for part in loc)


def _args_issues(node: ToolNode, tool: ToolSpec) -> list[Issue]:
    try:
        tool.params.model_validate(node.args)
    except ValidationError as error:
        return [
            Issue(
                "bad_tool_args",
                f"tool {node.tool} args {_location(item['loc'])}: {item['msg']}",
                node.id,
            )
            for item in error.errors()
            if not _templated(item["input"])
        ]
    return []


def _check_tools(spec: Workflow, tools: Mapping[str, ToolSpec]) -> list[Issue]:
    issues: list[Issue] = []
    for node in spec.nodes:
        if not isinstance(node, ToolNode):
            continue
        tool = tools.get(node.tool)
        if tool is None:
            issues.append(Issue("unknown_tool", f"tool {node.tool} is not registered", node.id))
            continue
        issues.extend(_args_issues(node, tool))
        if node.retry.max_attempts > 1 and not tool.idempotent:
            issues.append(
                Issue(
                    "retry_not_idempotent",
                    f"tool {node.tool} is not idempotent, so a retry could repeat its effect",
                    node.id,
                )
            )
    return issues


def _check_known_skills(spec: Workflow, skills: Collection[str]) -> list[Issue]:
    return [
        Issue("unknown_skill", f"skill {skill} is not in the skill catalog", node.id)
        for node in spec.nodes
        for skill in _node_skills(node)
        if skill not in skills
    ]


def _check_children(spec: Workflow, children: Mapping[tuple[str, int], Workflow]) -> list[Issue]:
    issues: list[Issue] = []
    for node in spec.nodes:
        if not isinstance(node, (MapNode, SubworkflowNode)) or node.workflow_id == spec.id:
            continue
        child = children.get((node.workflow_id, node.version))
        if child is None:
            issues.append(Issue("unknown_workflow", "referenced version does not exist", node.id))
            continue
        issues.extend(
            Issue(
                "child_policy_denied",
                f"{issue.message} in {node.workflow_id} version {node.version}, node {issue.node}",
                node.id,
            )
            for issue in check_policy(child, spec.policy)
        )
    return issues


def check_workflow(spec: Workflow, env: CheckEnv = NO_ENV) -> Checked:
    issues = [issue for check in CHECKS for issue in check(spec)]
    issues.extend(_check_queues(spec, env.direct_roles))
    issues.extend(_check_thinking(spec, env.direct_roles))
    if not any(issue.code in ("dangling_edge", "duplicate_node") for issue in issues):
        issues.extend(issue for check in GRAPH_CHECKS for issue in check(spec))
    if env.tools is not None:
        issues.extend(_check_tools(spec, env.tools))
    if env.skills is not None:
        issues.extend(_check_known_skills(spec, env.skills))
    if env.children is not None:
        issues.extend(_check_children(spec, env.children))
    return Checked(spec, tuple(dict.fromkeys(issues)))


def check_draft(
    draft: WorkflowDraft, workflow_id: str, version: int, env: CheckEnv = NO_ENV
) -> Checked:
    return check_workflow(draft_to_workflow(draft, workflow_id, version), env)
