from dataclasses import dataclass, field

from pydantic import BaseModel, JsonValue

from sosho_engine.errors import LoopLimitError, PolicyError, RunLimitError
from sosho_engine.execution.model import Failed, NodeStatus, Succeeded
from sosho_engine.spec.catalog import JsonDict
from sosho_engine.spec.kinds import AgentNode, LlmNode, Node, NodeKind, SkillNode
from sosho_engine.spec.models import Edge, Policy, Workflow
from sosho_engine.spec.templating import adjacency, incoming_edges, node_references, reachable


class Inherited(BaseModel):
    llm_budget: int
    allowed_kinds: list[NodeKind] | None
    allowed_tools: list[str] | None
    allowed_skills: list[str] | None = None
    max_depth: int


class RunParams(BaseModel):
    workflow_id: str
    version: int | None = None
    input: JsonDict = {}
    trigger_node: str | None = None
    depth: int = 0
    parent_run_id: str | None = None
    inherited: Inherited | None = None


class NodeJob(BaseModel):
    run_id: str
    node: Node
    data: dict[str, JsonValue]
    llm_left: int
    allowed_tools: list[str] | None = None
    allowed_skills: list[str] | None = None
    join_inputs: dict[str, JsonValue] = {}
    join_dead: list[str] = []
    blocked: list[str] = []


class RunPlan(BaseModel):
    spec: Workflow
    deadline_ms: int | None = None
    direct_roles: list[str] = []
    child_seconds: dict[str, float | None] = {}


FANOUT_KINDS = frozenset({"map", "subworkflow"})
COUNTED_KINDS = frozenset({"llm", "agent", "skill", "map", "subworkflow"})


def _want(node: Node) -> int:
    if isinstance(node, LlmNode):
        return node.retry.max_attempts
    if isinstance(node, (AgentNode, SkillNode)):
        return node.max_turns * node.retry.max_attempts
    return 0


def reserve(nodes: list[Node], left: int) -> dict[str, int]:
    remaining = max(left, 0)
    shares: dict[str, int] = {}
    for node in nodes:
        shares[node.id] = min(_want(node), remaining)
        remaining -= shares[node.id]
    fanout = [node for node in nodes if node.kind in FANOUT_KINDS]
    for node in fanout:
        shares[node.id] = remaining // len(fanout)
    return shares


def failure_charge(job: NodeJob, error: Exception) -> int:
    if job.node.kind not in COUNTED_KINDS or isinstance(error, (RunLimitError, PolicyError)):
        return 0
    return job.llm_left


def child_budget(reserved: int, children: int) -> int:
    return reserved // children if children else 0


def _meet[T](own: list[T] | None, inherited: list[T] | None) -> list[T] | None:
    if own is None:
        return inherited
    if inherited is None:
        return own
    return [item for item in own if item in inherited]


def effective_policy(policy: Policy, inherited: Inherited | None) -> Policy:
    if inherited is None:
        return policy
    return policy.model_copy(
        update={
            "allowed_kinds": _meet(policy.allowed_kinds, inherited.allowed_kinds),
            "allowed_tools": _meet(policy.allowed_tools, inherited.allowed_tools),
            "allowed_skills": _meet(policy.allowed_skills, inherited.allowed_skills),
            "max_llm_calls": min(policy.max_llm_calls, inherited.llm_budget),
            "max_depth": min(policy.max_depth, inherited.max_depth),
        }
    )


def inherit_from(spec: Workflow, reserved: int, children: int) -> Inherited:
    policy = spec.policy
    return Inherited(
        llm_budget=child_budget(reserved, children),
        allowed_kinds=policy.allowed_kinds,
        allowed_tools=policy.allowed_tools,
        allowed_skills=policy.allowed_skills,
        max_depth=policy.max_depth,
    )


def sum_calls(results: list[JsonDict]) -> int:
    total = 0
    for result in results:
        calls = result.get("llm_calls")
        total += calls if isinstance(calls, int) else 0
    return total


MIN_TIMEOUT_SECONDS = 0.001


def remaining_seconds(deadline_ms: int | None, now_ms: int) -> float | None:
    if deadline_ms is None:
        return None
    return max((deadline_ms - now_ms) / 1000, MIN_TIMEOUT_SECONDS)


def limit_seconds(own: float | None, remaining: float | None) -> float | None:
    limits = [value for value in (own, remaining) if value is not None]
    return min(limits) if limits else None


TAKEN = "taken"
DEAD = "dead"
FAILED_PATH = "failed_path"


@dataclass
class RunState:
    spec: Workflow
    run_input: JsonDict
    statuses: dict[str, NodeStatus] = field(default_factory=dict[str, NodeStatus])
    outputs: dict[str, JsonDict] = field(default_factory=dict[str, JsonDict])
    edge_states: dict[int, str] = field(default_factory=dict[int, str])
    loop_counts: dict[int, int] = field(default_factory=dict[int, int])
    executions: dict[str, int] = field(default_factory=dict[str, int])
    failures: dict[str, str] = field(default_factory=dict[str, str])

    def incoming(self) -> dict[str, list[int]]:
        return incoming_edges(self.spec.edges, include_loops=False)


def new_state(spec: Workflow, trigger_id: str, run_input: JsonDict) -> RunState:
    state = RunState(spec=spec, run_input=run_input)
    for node in spec.nodes:
        if node.kind != "trigger":
            continue
        if node.id == trigger_id:
            complete(state, node.id, run_input)
        else:
            skip(state, node.id)
    return state


def apply_outcome(state: RunState, node_id: str, outcome: Succeeded | Failed) -> None:
    if isinstance(outcome, Succeeded):
        complete(state, node_id, outcome.output)
    else:
        failure: JsonDict = {"error": outcome.error}
        complete(state, node_id, failure, failed=True)


def _branch_matches(edge: Edge, output: JsonDict) -> bool:
    return edge.when is None or output.get("branch") == edge.when


def skip(state: RunState, node_id: str) -> None:
    state.statuses[node_id] = NodeStatus.SKIPPED
    for index, edge in enumerate(state.spec.edges):
        if edge.source == node_id and not edge.loop:
            state.edge_states[index] = DEAD


def _edge_state(edge: Edge, output: JsonDict, failed: bool) -> str:
    if failed:
        return TAKEN if edge.when is None else FAILED_PATH
    return TAKEN if _branch_matches(edge, output) else DEAD


def complete(state: RunState, node_id: str, output: JsonDict, failed: bool = False) -> None:
    state.statuses[node_id] = NodeStatus.DONE
    state.outputs[node_id] = output
    state.executions[node_id] = state.executions.get(node_id, 0) + 1
    if failed:
        state.failures[node_id] = str(output.get("error"))
    else:
        state.failures.pop(node_id, None)
    for index, edge in enumerate(state.spec.edges):
        if edge.source != node_id or edge.loop:
            continue
        state.edge_states[index] = _edge_state(edge, output, failed)
    for index, edge in enumerate(state.spec.edges):
        if edge.source == node_id and edge.loop and _branch_matches(edge, output):
            _take_loop(state, index, edge)


def _exhausted(state: RunState, index: int, edge: Edge) -> bool:
    return state.loop_counts.get(index, 0) >= (edge.max_iterations or 0)


def blocked_branches(state: RunState, node_id: str) -> list[str]:
    return sorted(
        {
            edge.when
            for index, edge in enumerate(state.spec.edges)
            if edge.source == node_id
            and edge.loop
            and edge.when is not None
            and edge.on_limit == "exit"
            and _exhausted(state, index, edge)
        }
    )


def _take_loop(state: RunState, index: int, edge: Edge) -> None:
    if _exhausted(state, index, edge):
        if edge.on_limit == "fail":
            raise LoopLimitError(
                f"loop {edge.source} to {edge.target} passed {edge.max_iterations}"
            )
        return
    state.loop_counts[index] = state.loop_counts.get(index, 0) + 1
    plain = adjacency(state.spec.edges, include_loops=False)
    region = reachable([edge.target], plain)
    for node_id in region:
        state.statuses.pop(node_id, None)
    for edge_index, other in enumerate(state.spec.edges):
        if other.source in region:
            state.edge_states.pop(edge_index, None)


def settle(state: RunState) -> list[str]:
    incoming = state.incoming()
    while True:
        ready: list[str] = []
        changed = False
        for node in state.spec.nodes:
            if node.id in state.statuses:
                continue
            states = [state.edge_states.get(index) for index in incoming.get(node.id, [])]
            if not states or None in states:
                continue
            if TAKEN in states:
                ready.append(node.id)
            else:
                skip(state, node.id)
                changed = True
        if not changed:
            return sorted(ready)


def node_data(state: RunState, node: Node) -> dict[str, JsonValue]:
    wanted = node_references(node)
    outputs: dict[str, JsonValue] = {
        key: dict(value) for key, value in state.outputs.items() if key in wanted
    }
    iteration = state.executions.get(node.id, 0)
    run_input: JsonValue = dict(state.run_input)
    return {"input": run_input, "nodes": outputs, "loop": {"iteration": iteration}}


def join_inputs(state: RunState, node_id: str) -> tuple[dict[str, JsonValue], list[str]]:
    taken: dict[str, JsonValue] = {}
    dead: list[str] = []
    for index in state.incoming().get(node_id, []):
        source = state.spec.edges[index].source
        if state.edge_states.get(index) == TAKEN:
            taken[source] = dict(state.outputs[source])
        else:
            dead.append(source)
    return taken, sorted(dead)


def terminal_outputs(state: RunState) -> dict[str, JsonValue]:
    has_out = {edge.source for edge in state.spec.edges}
    return {
        node.id: dict(state.outputs[node.id])
        for node in state.spec.nodes
        if node.id not in has_out and state.statuses.get(node.id) == NodeStatus.DONE
    }
