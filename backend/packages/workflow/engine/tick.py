import asyncio
import logging
from datetime import datetime, timedelta

from dbos import DBOS, StepOptions
from pydantic import BaseModel, JsonValue, TypeAdapter

from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.problems import Refusal
from backend.packages.workflow.domain.triggers import due_schedules, minute_of, schedule_run_id
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.dbos_admin import FINISHED_STATUSES, TICK_NAME
from backend.packages.workflow.engine.resolvers import resolver_for
from backend.packages.workflow.engine.routing import TICK_QUEUE
from backend.packages.workflow.engine.starts import start_run

logger = logging.getLogger(__name__)
SCHEDULE_NAME = TICK_NAME
EVERY_MINUTE = "0 * * * * *"
KEEP_TICKS = timedelta(hours=24)
PRUNE_BATCH = 500


class DueRun(BaseModel):
    run_id: str
    version: int
    workflow: Workflow
    values: dict[str, JsonValue]


DUE_RUNS = TypeAdapter(list[DueRun])


def _find_due(minute: datetime) -> list[DueRun]:
    latest = engine_context.current().workflows.latest_versions()
    return [
        DueRun(
            run_id=schedule_run_id(record.workflow_id, record.version, minute),
            version=record.version,
            workflow=record.workflow,
            values=method.values,
        )
        for record, method in due_schedules(latest, minute)
    ]


async def find_due(minute_text: str) -> list[dict[str, JsonValue]]:
    due = await asyncio.to_thread(_find_due, datetime.fromisoformat(minute_text))
    return [item.model_dump(mode="json") for item in due]


async def launch_due(due: list[dict[str, JsonValue]]) -> list[str]:
    started: list[str] = []
    for item in DUE_RUNS.validate_python(due):
        resolver = await resolver_for(item.workflow)
        result = await start_run(item.workflow, item.version, item.values, resolver, item.run_id)
        if isinstance(result, Refusal):
            logger.warning(
                "schedule skipped workflow=%s reason=%s", item.workflow.id, result.reason
            )
        else:
            started.append(result)
    return started


async def start_due(minute: datetime) -> list[str]:
    return await launch_due(await find_due(minute_of(minute).isoformat()))


async def prune_ticks(scheduled_time: datetime) -> int:
    old = await DBOS.list_workflows_async(
        name=SCHEDULE_NAME,
        status=FINISHED_STATUSES,
        end_time=(scheduled_time - KEEP_TICKS).isoformat(),
        load_input=False,
        load_output=False,
        limit=PRUNE_BATCH,
    )
    ids = [item.workflow_id for item in old]
    if ids:
        await DBOS.delete_workflows_async(ids)
    return len(ids)


@DBOS.workflow(name=SCHEDULE_NAME)
async def schedule_tick(scheduled_time: datetime, context: object) -> None:
    del context
    minute = minute_of(scheduled_time).isoformat()
    due = await DBOS.run_step_async(StepOptions(name="find_due"), find_due, minute)
    await launch_due(due)
    await prune_ticks(scheduled_time)


async def register_schedule() -> None:
    if await DBOS.get_schedule_async(SCHEDULE_NAME):
        await DBOS.delete_schedule_async(SCHEDULE_NAME)
    await DBOS.register_queue_async(TICK_QUEUE, worker_concurrency=1)
    await DBOS.create_schedule_async(
        schedule_name=SCHEDULE_NAME,
        workflow_fn=schedule_tick,
        schedule=EVERY_MINUTE,
        queue_name=TICK_QUEUE,
    )
