import asyncio
import json
import time
from collections import defaultdict
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, replace

from dbos import DBOS, SetWorkflowID, SetWorkflowTimeout, StepOptions, WorkflowHandleAsync
from pydantic import BaseModel, JsonValue

from sosho_engine import runtime
from sosho_engine.errors import NodeFailedError, RunLimitError
from sosho_engine.execution.durable import (
    cancel_children,
    get_queue,
    outside_workflow,
    run_options,
)
from sosho_engine.execution.model import (
    ChildId,
    Failed,
    FollowUpChild,
    NodeChild,
    NodeFailed,
    NodeFinished,
    NodeProgress,
    NodeStarted,
    NodeStatus,
    ProgressSnapshot,
    RunEvent,
    RunFinished,
    RunStarted,
    RunStatus,
    Succeeded,
    Waiting,
    attempt_of,
)
from sosho_engine.execution.nodes import node_workflow, run_inline_step
from sosho_engine.execution.scheduler import (
    Inherited,
    NodeJob,
    RunParams,
    RunPlan,
    RunState,
    apply_outcome,
    blocked_branches,
    effective_policy,
    failure_charge,
    inherit_from,
    join_inputs,
    limit_seconds,
    new_state,
    node_data,
    remaining_seconds,
    reserve,
    settle,
    sum_calls,
    terminal_outputs,
)
from sosho_engine.spec.catalog import JsonDict, apply_role_defaults
from sosho_engine.spec.kinds import (
    FinishedTrigger,
    LlmNode,
    MapNode,
    Node,
    QueueName,
    SubworkflowNode,
    TriggerNode,
    is_host_node,
    runs_as_child,
)
from sosho_engine.spec.models import Workflow
from sosho_engine.spec.templating import map_items_path, reachable, render_value, require_path
from sosho_engine.spec.validation import CheckEnv, SpecInvalidError, check_workflow

LOG_STREAM = "log"
PROGRESS_EVENT = "progress"
PREVIEW_LIMIT = 4000


def preview(value: JsonValue) -> JsonValue:
    text = json.dumps(value, sort_keys=True)
    if len(text) <= PREVIEW_LIMIT:
        return value
    return {"truncated": text[:PREVIEW_LIMIT]}


@dataclass
class Telemetry:
    attempt: int
    seq: int = 0

    async def _write(self, make: Callable[[int, int], RunEvent]) -> None:
        self.seq += 1
        event = make(self.attempt, self.seq)
        await DBOS.write_stream_async(LOG_STREAM, event.model_dump(mode="json"))

    async def run_started(self, workflow_id: str, version: int) -> None:
        await self._write(
            lambda a, q: RunStarted(attempt=a, seq=q, workflow_id=workflow_id, version=version)
        )

    async def node_started(self, node: str) -> None:
        await self._write(lambda a, q: NodeStarted(attempt=a, seq=q, node=node))

    async def node_finished(self, node: str, output: JsonValue) -> None:
        await self._write(lambda a, q: NodeFinished(attempt=a, seq=q, node=node, output=output))

    async def node_failed(self, node: str, error: str) -> None:
        await self._write(lambda a, q: NodeFailed(attempt=a, seq=q, node=node, error=error))

    async def run_finished(self, status: RunStatus) -> None:
        await self._write(lambda a, q: RunFinished(attempt=a, seq=q, status=status))

    async def progress(self, snapshot: ProgressSnapshot) -> None:
        await DBOS.set_event_async(PROGRESS_EVENT, snapshot.model_dump(mode="json"))

    async def close(self) -> None:
        await DBOS.close_stream_async(LOG_STREAM)


Handle = WorkflowHandleAsync[JsonDict]
Launcher = Callable[[JsonDict], Awaitable[Handle]]


def _child(
    node: MapNode | SubworkflowNode,
    job: NodeJob,
    depth: int,
    data: JsonDict,
    inherited: Inherited,
) -> RunParams:
    return RunParams(
        workflow_id=node.workflow_id,
        version=node.version,
        input=data,
        depth=depth + 1,
        parent_run_id=job.run_id,
        inherited=inherited,
    )


def plan_fanout(
    node: MapNode | SubworkflowNode, job: NodeJob, spec: Workflow, depth: int
) -> list[RunParams]:
    if isinstance(node, SubworkflowNode):
        rendered = render_value(dict(node.input), job.data)
        if not isinstance(rendered, dict):
            raise NodeFailedError(f"subworkflow {node.id} input is not an object")
        return [_child(node, job, depth, rendered, inherit_from(spec, job.llm_left, 1))]
    items = require_path(job.data, map_items_path(node))
    if not isinstance(items, list):
        raise NodeFailedError(f"map {node.id} items path {node.items} is not a list")
    if len(items) > node.max_items:
        raise NodeFailedError(f"map {node.id} has {len(items)} items, above {node.max_items}")
    parent_input = job.data.get("input")
    inherited = inherit_from(spec, job.llm_left, len(items))
    return [
        _child(
            node,
            job,
            depth,
            {"item": item, "index": index, "parent_input": parent_input},
            inherited,
        )
        for index, item in enumerate(items)
    ]


async def start_fanout(
    launch: Launcher, params: list[RunParams], base: NodeChild, run_seconds: float | None
) -> list[Handle]:
    handles: list[Handle] = []
    for index, item in enumerate(params):
        with run_options(ChildId.build(replace(base, item=index)), run_seconds):
            handles.append(await launch(item.model_dump(mode="json")))
    return handles


def merge_fanout(node: MapNode | SubworkflowNode, results: list[JsonDict]) -> JsonDict:
    if isinstance(node, SubworkflowNode):
        return {"output": results[0].get("output"), "status": results[0].get("status")}
    outputs: list[JsonValue] = [result.get("output") for result in results]
    return {"results": outputs, "count": len(outputs)}


class Launch(BaseModel):
    params: RunParams
    timeout: int


def has_finished_cycle(links: Iterable[tuple[str, str]], workflow_id: str) -> bool:
    adjacency: dict[str, list[str]] = defaultdict(list)
    for source, follower in links:
        adjacency[source].append(follower)
    return workflow_id in reachable(adjacency.get(workflow_id, []), adjacency)


async def finished_targets(
    workflow_id: str, run_id: str, status: str, output: JsonValue, depth: int
) -> list[JsonDict]:
    store = runtime.current().store
    targets: list[JsonDict] = []
    for row in await asyncio.to_thread(store.finished_triggers, workflow_id):
        spec = await asyncio.to_thread(store.get_version, row.workflow_id, row.version)
        node = spec.node_map().get(row.node_id)
        if not isinstance(node, FinishedTrigger) or node.on_status not in ("any", status):
            continue
        if depth + 1 > spec.policy.max_depth:
            continue
        payload: JsonDict = {"source_run_id": run_id, "status": status, "output": output}
        params = RunParams(
            workflow_id=row.workflow_id,
            version=row.version,
            trigger_node=row.node_id,
            input=payload,
            depth=depth + 1,
            parent_run_id=run_id,
        )
        launch = Launch(params=params, timeout=spec.policy.max_run_seconds)
        targets.append(launch.model_dump(mode="json"))
    return targets


async def prepare_scheduled(context: object) -> JsonDict:
    params = RunParams.model_validate(context)
    store = runtime.current().store
    spec = await asyncio.to_thread(store.get_version, params.workflow_id, params.version)
    pinned = params.model_copy(update={"version": spec.version})
    return Launch(params=pinned, timeout=spec.policy.max_run_seconds).model_dump(mode="json")


TIMEOUT_GRACE_SECONDS = 30.0
Announce = Callable[[dict[str, Waiting]], Awaitable[None]]


@dataclass(frozen=True)
class RunContext:
    run_id: str
    spec: Workflow
    params: RunParams
    plan: RunPlan
    attempt: int = 0
    now_ms: int = 0

    def remaining(self) -> float | None:
        return remaining_seconds(self.plan.deadline_ms, self.now_ms)


@dataclass(frozen=True)
class Settled:
    outcome: Succeeded | Failed
    cause: Exception | None = None


class WaveFailedError(Exception):
    def __init__(self, node_id: str, failed: Settled) -> None:
        error = failed.outcome.error if isinstance(failed.outcome, Failed) else ""
        super().__init__(f"node {node_id} failed: {error}")
        self.node_id = node_id
        self.error = error
        self.cause = failed.cause


@dataclass
class Dispatch:
    job: NodeJob
    child: WorkflowHandleAsync[JsonDict] | None = None
    fanout: list[Handle] | None = None
    waiting: Waiting | None = None
    error: Exception | None = None

    def is_inline(self) -> bool:
        return self.child is None and self.fanout is None and self.error is None


def make_jobs(ctx: RunContext, state: RunState, ready: list[str], llm_used: int) -> list[NodeJob]:
    nodes = ctx.spec.node_map()
    shares = reserve(
        [nodes[node_id] for node_id in ready], ctx.spec.policy.max_llm_calls - llm_used
    )
    jobs: list[NodeJob] = []
    for node_id in ready:
        node = nodes[node_id]
        if isinstance(node, LlmNode):
            node = apply_role_defaults(node, ctx.plan.direct_roles)
        inputs, dead = join_inputs(state, node_id) if node.kind == "join" else ({}, [])
        jobs.append(
            NodeJob(
                run_id=ctx.run_id,
                node=node,
                data=node_data(state, node),
                llm_left=shares[node_id],
                allowed_tools=ctx.spec.policy.allowed_tools,
                allowed_skills=ctx.spec.policy.allowed_skills,
                join_inputs=inputs,
                join_dead=dead,
                blocked=blocked_branches(state, node_id),
                on_host=is_host_node(node, ctx.plan.direct_roles),
            )
        )
    return jobs


def child_id(ctx: RunContext, state: RunState, node_id: str) -> NodeChild:
    return NodeChild(ctx.run_id, node_id, state.executions.get(node_id, 0) + 1)


def _is_child(ctx: RunContext, job: NodeJob) -> bool:
    return runs_as_child(job.node, ctx.plan.direct_roles)


async def _enqueue(queue: str | None, payload: dict[str, JsonValue]) -> Handle:
    if queue is None:
        return await DBOS.start_workflow_async(node_workflow, payload)
    return await (await get_queue(queue)).enqueue_async(node_workflow, payload)


async def _start_child(ctx: RunContext, job: NodeJob, cid: str) -> WorkflowHandleAsync[JsonDict]:
    node = job.node
    remaining = ctx.remaining()
    on_host = is_host_node(node, ctx.plan.direct_roles)
    queue = QueueName.HOST if on_host else node.queue
    payload: dict[str, JsonValue] = job.model_dump(mode="json")
    with SetWorkflowID(cid):
        if on_host:
            own = (
                None
                if node.timeout_seconds is None
                else node.timeout_seconds + TIMEOUT_GRACE_SECONDS
            )
            with SetWorkflowTimeout(limit_seconds(own, remaining)):
                return await _enqueue(queue, payload)
        return await _enqueue(queue, payload)


def _failed(job: NodeJob, error: Exception) -> Settled:
    return Settled(Failed(error=str(error), charge=failure_charge(job, error)), error)


async def _run_inline(job: NodeJob) -> Settled:
    try:
        return Settled(Succeeded.model_validate(await run_inline_step(job)))
    except Exception as error:
        return _failed(job, error)


async def _result_of(handle: Handle) -> JsonDict:
    try:
        return await handle.get_result()
    except asyncio.CancelledError as error:
        current = asyncio.current_task()
        if current is not None and current.cancelling() > 0:
            raise
        raise NodeFailedError(f"child run {handle.workflow_id} was cancelled") from error


async def _collect_child(job: NodeJob, handle: Handle) -> Settled:
    try:
        return Settled(Succeeded.model_validate(await _result_of(handle)))
    except Exception as error:
        return _failed(job, error)


async def _collect_fanout(
    job: NodeJob, node: MapNode | SubworkflowNode, handles: list[Handle]
) -> Settled:
    try:
        results = [await _result_of(handle) for handle in handles]
    except Exception as error:
        return _failed(job, error)
    return Settled(Succeeded(output=merge_fanout(node, results), llm_calls=sum_calls(results)))


def _child_timeout(ctx: RunContext, node: MapNode | SubworkflowNode) -> float | None:
    return limit_seconds(ctx.plan.child_seconds.get(node.id), ctx.remaining())


async def _dispatch(ctx: RunContext, state: RunState, job: NodeJob, runner: Launcher) -> Dispatch:
    node = job.node
    base = child_id(ctx, state, node.id)
    cid = ChildId.build(base)
    if isinstance(node, (MapNode, SubworkflowNode)):
        params = plan_fanout(node, job, ctx.spec, ctx.params.depth)
        timeout = _child_timeout(ctx, node)
        return Dispatch(job, fanout=await start_fanout(runner, params, base, timeout))
    if _is_child(ctx, job):
        waiting = Waiting(child_id=cid) if node.kind == "human" else None
        child = await _start_child(ctx, job, cid)
        return Dispatch(job, child=child, waiting=waiting)
    return Dispatch(job)


async def _settle(dispatch: Dispatch) -> Settled:
    if dispatch.is_inline():
        return await _run_inline(dispatch.job)
    if dispatch.error is not None:
        return Settled(Failed(error=str(dispatch.error)), dispatch.error)
    node = dispatch.job.node
    if dispatch.fanout is not None and isinstance(node, (MapNode, SubworkflowNode)):
        return await _collect_fanout(dispatch.job, node, dispatch.fanout)
    if dispatch.child is not None:
        return await _collect_child(dispatch.job, dispatch.child)
    return _failed(dispatch.job, RuntimeError(f"node {node.id} was not dispatched"))


async def _await_outcomes(
    ctx: RunContext, tasks: dict[str, asyncio.Task[Settled]]
) -> dict[str, Settled]:
    nodes = ctx.spec.node_map()
    order = {task: index for index, task in enumerate(tasks.values())}
    names = {task: node_id for node_id, task in tasks.items()}
    pending = set(tasks.values())
    outcomes: dict[str, Settled] = {}
    try:
        while pending:
            done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
            for task in sorted(done, key=lambda item: order[item]):
                node_id = names[task]
                outcomes[node_id] = task.result()
                failed = isinstance(outcomes[node_id].outcome, Failed)
                if failed and not nodes[node_id].continue_on_error:
                    raise WaveFailedError(node_id, outcomes[node_id])
    finally:
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
    return outcomes


async def run_wave(
    ctx: RunContext,
    state: RunState,
    jobs: list[NodeJob],
    runner: Launcher,
    announce: Announce,
) -> dict[str, Settled]:
    dispatches: list[Dispatch] = []
    for job in jobs:
        try:
            dispatches.append(await _dispatch(ctx, state, job, runner))
        except Exception as error:
            dispatches.append(Dispatch(job, error=error))
    waiting = {d.job.node.id: d.waiting for d in dispatches if d.waiting is not None}
    if waiting:
        await announce(waiting)
    tasks = {d.job.node.id: asyncio.create_task(_settle(d)) for d in dispatches}
    return await _await_outcomes(ctx, tasks)


@dataclass
class Run:
    ctx: RunContext
    state: RunState
    tel: Telemetry
    steps: int = 0
    llm_calls: int = 0

    def snapshot(
        self, status: RunStatus, running: list[str], waiting: dict[str, Waiting] | None = None
    ) -> ProgressSnapshot:
        attempt = self.tel.attempt
        nodes = {
            node.id: NodeProgress(
                status=self.state.statuses.get(node.id, NodeStatus.PENDING), attempt=attempt
            )
            for node in self.ctx.spec.nodes
        }
        for node_id in running:
            nodes[node_id] = NodeProgress(status=NodeStatus.RUNNING, attempt=attempt)
        return ProgressSnapshot(
            status=status,
            nodes=nodes,
            steps=self.steps,
            llm_calls=self.llm_calls,
            waiting={node_id: item.child_id for node_id, item in (waiting or {}).items()},
        )


async def _plan_run(run_id: str, workflow_id: str, version: int | None) -> JsonDict:
    current = runtime.current()
    store = current.store
    await asyncio.to_thread(store.register_run, run_id, workflow_id)
    spec = await asyncio.to_thread(store.get_version, workflow_id, version)
    status = await outside_workflow(DBOS.get_workflow_status_async(run_id))
    child_seconds: dict[str, float | None] = {}
    children: list[Workflow] = []
    for node in spec.nodes:
        if isinstance(node, (MapNode, SubworkflowNode)):
            child = await asyncio.to_thread(store.get_version, node.workflow_id, node.version)
            child_seconds[node.id] = child.policy.max_run_seconds
            children.append(child)
    plan = RunPlan(
        spec=spec,
        deadline_ms=status.workflow_deadline_epoch_ms if status else None,
        direct_roles=list(current.settings.direct_roles),
        child_seconds=child_seconds,
        skills=await asyncio.to_thread(store.list_skills),
        children=children,
    )
    return plan.model_dump(mode="json")


async def _now_ms() -> int:
    return time.time_ns() // 10**6


async def read_attempt(run_id: str) -> int:
    status = await outside_workflow(DBOS.get_workflow_status_async(run_id))
    return attempt_of(status.recovery_attempts if status else None)


def _checked_spec(parsed: RunParams, plan: RunPlan) -> Workflow:
    policy = effective_policy(plan.spec.policy, parsed.inherited)
    limited = plan.spec.model_copy(update={"policy": policy})
    env = CheckEnv(
        tools=runtime.current().tools.by_name(),
        skills=plan.skills,
        direct_roles=plan.direct_roles,
        children={(child.id, child.version): child for child in plan.children},
    )
    try:
        return check_workflow(limited, env).require()
    except SpecInvalidError as error:
        raise NodeFailedError(str(error)) from error


async def _begin(params: JsonDict) -> RunContext:
    parsed = RunParams.model_validate(params)
    options = StepOptions(name="plan_run")
    run_id = current_run_id()
    raw = await DBOS.run_step_async(options, _plan_run, run_id, parsed.workflow_id, parsed.version)
    plan = RunPlan.model_validate(raw)
    spec = _checked_spec(parsed, plan)
    if parsed.depth > spec.policy.max_depth:
        raise RunLimitError(f"run depth {parsed.depth} is above {spec.policy.max_depth}")
    trigger = spec.node_map().get(parsed.trigger_node or spec.entry)
    if not isinstance(trigger, TriggerNode):
        raise NodeFailedError(f"trigger node {parsed.trigger_node} is not a trigger")
    return RunContext(run_id, spec, parsed, plan, await read_attempt(run_id))


def current_run_id() -> str:
    run_id = DBOS.workflow_id
    if run_id is None:
        raise NodeFailedError("a run must execute inside a DBOS workflow")
    return run_id


async def launch_run(payload: dict[str, JsonValue]) -> Handle:
    return await DBOS.start_workflow_async(run_workflow, payload)


async def _apply(run: Run, node: Node, settled: Settled) -> None:
    outcome = settled.outcome
    if isinstance(outcome, Failed):
        run.llm_calls += outcome.charge
        await run.tel.node_failed(node.id, outcome.error)
    else:
        run.llm_calls += outcome.llm_calls
    apply_outcome(run.state, node.id, outcome)
    if isinstance(outcome, Succeeded):
        await run.tel.node_finished(node.id, preview(outcome.output))


async def _wave(run: Run, ready: list[str]) -> None:
    now = await DBOS.run_step_async(StepOptions(name="clock"), _now_ms)
    ctx = replace(run.ctx, now_ms=now)
    jobs = make_jobs(ctx, run.state, ready, run.llm_calls)
    for node_id in ready:
        await run.tel.node_started(node_id)
    await run.tel.progress(run.snapshot(RunStatus.RUNNING, ready))

    async def announce(waiting: dict[str, Waiting]) -> None:
        await run.tel.progress(run.snapshot(RunStatus.WAITING, ready, waiting))

    try:
        outcomes = await run_wave(ctx, run.state, jobs, launch_run, announce)
    except WaveFailedError as failed:
        await run.tel.node_failed(failed.node_id, failed.error)
        message = f"node {failed.node_id} failed: {failed.error}"
        raise NodeFailedError(message) from failed.cause
    nodes = run.ctx.spec.node_map()
    for job in jobs:
        await _apply(run, nodes[job.node.id], outcomes[job.node.id])
    await run.tel.progress(run.snapshot(RunStatus.RUNNING, []))


async def _drive(run: Run) -> None:
    limit = run.ctx.spec.policy.max_steps
    while ready := settle(run.state):
        run.steps += len(ready)
        if run.steps > limit:
            raise RunLimitError(f"the run passed {limit} node executions")
        await _wave(run, ready)


async def _start_follow_ups(run: Run, status: RunStatus, output: JsonValue) -> None:
    ctx = run.ctx
    if ctx.params.inherited is not None:
        return
    targets = await DBOS.run_step_async(
        StepOptions(name="finished_targets"),
        finished_targets,
        ctx.params.workflow_id,
        ctx.run_id,
        status.value,
        output,
        ctx.params.depth,
    )
    for index, raw in enumerate(targets):
        launch = Launch.model_validate(raw)
        with run_options(ChildId.build(FollowUpChild(ctx.run_id, index)), launch.timeout):
            await DBOS.start_workflow_async(run_workflow, launch.params.model_dump(mode="json"))


async def _finish(run: Run, status: RunStatus, output: JsonValue) -> None:
    try:
        await run.tel.run_finished(status)
        await run.tel.progress(run.snapshot(status, []))
    finally:
        await run.tel.close()
    await _start_follow_ups(run, status, output)


@DBOS.workflow()
async def run_workflow(params: dict[str, JsonValue]) -> dict[str, JsonValue]:
    ctx = await _begin(params)
    spec = ctx.spec
    trigger_id = ctx.params.trigger_node or spec.entry
    run = Run(ctx, new_state(spec, trigger_id, ctx.params.input), Telemetry(ctx.attempt))
    await run.tel.run_started(spec.id, spec.version)
    try:
        await _drive(run)
    except Exception as error:
        await cancel_children(ctx.run_id)
        await _finish(run, RunStatus.FAILED, {"error": str(error)})
        raise
    output = terminal_outputs(run.state)
    await _finish(run, RunStatus.SUCCEEDED, output)
    statuses: dict[str, JsonValue] = {k: v.value for k, v in run.state.statuses.items()}
    failures: dict[str, JsonValue] = dict(run.state.failures)
    return {
        "status": RunStatus.SUCCEEDED.value,
        "output": output,
        "nodes": statuses,
        "steps": run.steps,
        "llm_calls": run.llm_calls,
        "failures": failures,
    }


@DBOS.workflow()
async def scheduled_run(scheduled_time: object, context: object) -> None:
    del scheduled_time
    raw = await DBOS.run_step_async(StepOptions(name="schedule_start"), prepare_scheduled, context)
    launch = Launch.model_validate(raw)
    with run_options(f"{current_run_id()}:run", launch.timeout):
        await DBOS.start_workflow_async(run_workflow, launch.params.model_dump(mode="json"))


REGISTERED = (run_workflow, node_workflow, scheduled_run)
