import asyncio
from dataclasses import dataclass, field

from dbos import DBOS, SetWorkflowID
from pydantic import JsonValue

from backend.common.clock import utc_now
from backend.database.workflow.records import HumanRequest, NodeRunRecord, RunRecord, RunSummary
from backend.packages.workflow.domain.errors import NotInWorkflowError
from backend.packages.workflow.domain.nodes import EndNode, Node, StartNode
from backend.packages.workflow.domain.readiness import bind_inputs, blocked_nodes, ready_nodes
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine import subflow_node
from backend.packages.workflow.engine.dbos_admin import RUN_NAME
from backend.packages.workflow.engine.human_reply import deliver
from backend.packages.workflow.engine.ids import node_run_id
from backend.packages.workflow.engine.messages import DONE_TOPIC, receive, step
from backend.packages.workflow.engine.node_workflow import node_workflow
from backend.packages.workflow.engine.outcomes import STOPPED, is_stop, skipped
from backend.packages.workflow.engine.payloads import NodePayload, RunPayload
from backend.packages.workflow.engine.routing import queue_for, start_on


async def _skip_body(run_id: str, node_id: str, cause: str) -> dict[str, JsonValue]:
    record = skipped(run_id, node_id, cause)
    await asyncio.to_thread(engine_context.current().store.save_node_run, record)
    return record.model_dump(mode="json")


async def _begin_body(run_id: str, job: RunPayload) -> None:
    record = RunRecord(
        id=run_id,
        workflow_id=job.workflow.id,
        version=job.version,
        status="running",
        inputs=job.inputs,
        parent_run_id=job.parent_run_id,
        parent_node_id=job.parent_node_id,
        started_at=utc_now(),
    )
    await asyncio.to_thread(engine_context.current().store.begin_run, record)


async def _finish_body(run_id: str, summary: dict[str, JsonValue]) -> None:
    parsed = RunSummary.model_validate(summary)
    await asyncio.to_thread(engine_context.current().store.finish_run, run_id, parsed, utc_now())


async def _cancel_body(run_id: str) -> list[dict[str, JsonValue]]:
    store = engine_context.current().store
    found = await asyncio.to_thread(store.cancel_requests, run_id, utc_now())
    return [r.model_dump(mode="json") for r in found]


async def _stop_body(run_id: str) -> None:
    await asyncio.to_thread(engine_context.current().store.mark_stopping, run_id)


@dataclass
class RunLoop:
    run_id: str
    job: RunPayload
    records: dict[str, NodeRunRecord] = field(default_factory=dict[str, NodeRunRecord])
    statuses: dict[str, str] = field(default_factory=dict[str, str])
    produced: dict[str, dict[str, JsonValue]] = field(
        default_factory=dict[str, dict[str, JsonValue]]
    )
    running: set[str] = field(default_factory=set[str])
    stopper: str | None = None
    rounds: int = 0

    async def skip_blocked(self) -> bool:
        workflow = self.job.workflow
        blocked = blocked_nodes(workflow, self.statuses)
        if self.stopper is not None and not self.running:
            blocked = [(n.id, self.stopper) for n in workflow.nodes if n.id not in self.statuses]
        for node_id, cause in blocked:
            raw = await DBOS.run_step_async(
                step(f"skip:{node_id}"), _skip_body, self.run_id, node_id, cause
            )
            self.records[node_id] = NodeRunRecord.model_validate(raw)
            self.statuses[node_id] = "not_run"
        return bool(blocked)

    async def launch_ready(self) -> None:
        if self.stopper is not None:
            return
        for node in ready_nodes(self.job.workflow, self.statuses):
            if node.id not in self.running:
                self.running.add(node.id)
                await self._launch(node)

    async def _launch(self, node: Node) -> None:
        values = (
            self.job.inputs
            if isinstance(node, StartNode)
            else bind_inputs(self.job.workflow, node, self.produced)
        )
        payload = NodePayload(
            parent_id=self.run_id, run_id=self.run_id, node=node, values=values, attempt=1
        )
        with SetWorkflowID(node_run_id(self.run_id, node.id, 1)):
            await start_on(node_workflow, payload.model_dump(mode="json"), queue_for(node))

    async def cancel_round(self) -> None:
        if self.stopper is None:
            return
        self.rounds += 1
        raw = await DBOS.run_step_async(step(f"cancel:{self.rounds}"), _cancel_body, self.run_id)
        for item in raw:
            await deliver(HumanRequest.model_validate(item))

    async def take(self, record: NodeRunRecord) -> None:
        self.running.discard(record.node_id)
        self.records[record.node_id] = record
        self.statuses[record.node_id] = record.status
        if record.status == "stopped" and self.stopper is None:
            self.stopper = record.node_id
            await DBOS.run_step_async(step("stop_mark"), _stop_body, self.run_id)
        if record.status == "done":
            self.produced[record.node_id] = record.outputs

    async def run(self) -> dict[str, NodeRunRecord]:
        while True:
            skipped_any = await self.skip_blocked()
            await self.launch_ready()
            if not self.running:
                if skipped_any:
                    continue
                return self.records
            await self.cancel_round()
            raw = await receive(DONE_TOPIC)
            await self.take(NodeRunRecord.model_validate(raw))

    def summary(self) -> RunSummary:
        nodes = self.job.workflow.nodes
        if any(is_stop(r) for r in self.records.values()):
            return RunSummary(status="stopped", error=STOPPED)
        failed = [r for n in nodes if (r := self.records.get(n.id)) and r.status == "failed"]
        if failed:
            return RunSummary(status="failed", error=failed[0].error, failed_node=failed[0].node_id)
        ends = [r for n in nodes if isinstance(n, EndNode) and (r := self.records.get(n.id))]
        return RunSummary(status="done", outputs=ends[0].inputs if ends else {})


async def _finish(run_id: str, summary: RunSummary) -> None:
    await DBOS.run_step_async(
        step("run_finish"), _finish_body, run_id, summary.model_dump(mode="json")
    )


@DBOS.workflow(name=RUN_NAME)
async def run_workflow(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    job = RunPayload.model_validate(payload)
    run_id = DBOS.workflow_id
    if run_id is None:
        raise NotInWorkflowError("a run must execute inside a DBOS workflow")
    await DBOS.run_step_async(step("run_begin"), _begin_body, run_id, job)
    loop = RunLoop(run_id, job)
    try:
        await loop.run()
    except Exception as error:
        await _finish(run_id, RunSummary(status="failed", error=str(error)))
        raise
    summary = loop.summary()
    await _finish(run_id, summary)
    return summary.model_dump(mode="json")


subflow_node.use_starter(run_workflow)
