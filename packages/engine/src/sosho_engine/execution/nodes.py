import json
import time

from dbos import DBOS, StepOptions
from pydantic import BaseModel, JsonValue, ValidationError
from pydantic_ai.direct import model_request
from pydantic_ai.messages import ModelMessage, ModelRequest
from pydantic_ai.models import Model
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.settings import ModelSettings

from sosho_engine import runtime
from sosho_engine.errors import NodeFailedError, PolicyError, RunLimitError
from sosho_engine.execution.model import Succeeded
from sosho_engine.execution.scheduler import NodeJob
from sosho_engine.host.pi import attempt_number, execute_host, parse_json_text
from sosho_engine.runtime import ModelFactory
from sosho_engine.settings import Settings
from sosho_engine.spec.catalog import JsonDict, ToolArgsError
from sosho_engine.spec.kinds import (
    HumanAction,
    HumanNode,
    JoinNode,
    LlmNode,
    NodeBase,
    RouterNode,
    ToolNode,
    WaitNode,
)
from sosho_engine.spec.templating import evaluate, render_template, render_value


def route(node: RouterNode, data: dict[str, JsonValue], blocked: list[str]) -> JsonDict:
    for branch in node.branches:
        if branch.name not in blocked and evaluate(branch.when, data):
            return {"branch": branch.name}
    if node.default is None or node.default in blocked:
        raise NodeFailedError(f"router {node.id} matched no branch")
    return {"branch": node.default}


def join(node: JoinNode, job: NodeJob) -> JsonDict:
    if node.require_all and job.join_dead:
        raise NodeFailedError(f"join {node.id} lacks inputs from {job.join_dead}")
    dead: list[JsonValue] = list(job.join_dead)
    return {"inputs": job.join_inputs, "dead": dead}


def check_tool_allowed(name: str, allowed: list[str] | None) -> None:
    if allowed is not None and name not in allowed:
        raise PolicyError(f"policy denies tool {name}")


async def run_tool(node: ToolNode, job: NodeJob) -> JsonDict:
    check_tool_allowed(node.tool, job.allowed_tools)
    spec = runtime.current().tools.get(node.tool)
    rendered = render_value(dict(node.args), job.data)
    if not isinstance(rendered, dict):
        raise NodeFailedError(f"tool {node.tool} args are not an object")
    try:
        return await spec.run(rendered)
    except ToolArgsError as error:
        raise NodeFailedError(f"tool {node.tool} args are not valid: {error}") from error


def _llm_settings(node: LlmNode) -> ModelSettings:
    settings = ModelSettings()
    if node.temperature is not None:
        settings["temperature"] = node.temperature
    if node.max_tokens is not None:
        settings["max_tokens"] = node.max_tokens
    return settings


async def run_llm(node: LlmNode, job: NodeJob) -> Succeeded:
    attempt = attempt_number()
    if attempt > job.llm_left:
        raise RunLimitError("the LLM call budget is used")
    messages: list[ModelMessage] = [
        ModelRequest.user_text_prompt(
            render_template(node.prompt, job.data),
            instructions=render_template(node.system, job.data) if node.system else None,
        )
    ]
    model = runtime.current().models(node.role)
    response = await model_request(model, messages, model_settings=_llm_settings(node))
    text = response.text or ""
    output: JsonDict = {"text": text, "role": node.role}
    if node.json_output:
        output["data"] = parse_json_text(text)
    return Succeeded(output=output, llm_calls=attempt)


async def execute_inline(job: NodeJob) -> Succeeded:
    node = job.node
    if isinstance(node, RouterNode):
        return Succeeded(output=route(node, job.data, job.blocked))
    if isinstance(node, JoinNode):
        return Succeeded(output=join(node, job))
    if isinstance(node, ToolNode):
        return Succeeded(output=await run_tool(node, job))
    if isinstance(node, LlmNode):
        return await run_llm(node, job)
    raise NodeFailedError(f"node {node.id} of kind {node.kind} is not an inline node")


HUMAN_TOPIC = "human"
PENDING_EVENT = "pending"
MAX_REJECTED_REPLIES = 20
MAX_REJECTED_CHARS = 2000


class RejectedReply(BaseModel):
    reply: JsonValue
    reason: str


class PendingEvent(BaseModel):
    node_id: str
    prompt: str
    show: str | None = None
    actions: list[HumanAction]
    wait_seconds: float
    rejected_replies: list[RejectedReply] = []


class HumanReply(BaseModel):
    action: HumanAction
    value: JsonValue = None


async def _deadline(seconds: float) -> float:
    return time.time() + seconds


async def _remaining(deadline: float) -> float:
    return max(deadline - time.time(), 0.0)


def _offered(node: HumanNode, job: NodeJob) -> list[HumanAction]:
    offered: list[HumanAction] = [a for a in node.actions if a not in job.blocked]
    if not offered:
        raise NodeFailedError(f"human {node.id} has no action left at the loop cap")
    return offered


def _reply_problem(message: JsonValue, offered: list[HumanAction]) -> HumanReply | str:
    try:
        reply = HumanReply.model_validate(message)
    except ValidationError as error:
        count = error.error_count()
        return f"the reply is not valid: {count} error{'' if count == 1 else 's'}"
    if reply.action not in offered:
        return f"action {reply.action} is not offered"
    return reply


def _bounded(message: JsonValue) -> JsonValue:
    text = json.dumps(message, sort_keys=True)
    return message if len(text) <= MAX_REJECTED_CHARS else {"truncated": text[:MAX_REJECTED_CHARS]}


async def _record_rejected(pending: dict[str, JsonValue], message: JsonValue, reason: str) -> None:
    rejected = pending.get("rejected_replies")
    entries: list[JsonValue] = list(rejected) if isinstance(rejected, list) else []
    message = _bounded(message)
    entries.append({"reply": message, "reason": reason})
    pending["rejected_replies"] = entries[-MAX_REJECTED_REPLIES:]
    await DBOS.set_event_async(PENDING_EVENT, pending)


async def await_reply(
    node: HumanNode, offered: list[HumanAction], pending: dict[str, JsonValue]
) -> HumanReply | None:
    deadline = await DBOS.run_step_async(
        StepOptions(name="human_deadline"), _deadline, node.wait_seconds
    )
    while True:
        remaining = await DBOS.run_step_async(
            StepOptions(name="human_remaining"), _remaining, deadline
        )
        message = await DBOS.recv_async(HUMAN_TOPIC, timeout_seconds=remaining)
        if message is None:
            return None
        reply = _reply_problem(message, offered)
        if isinstance(reply, HumanReply):
            return reply
        await _record_rejected(pending, message, reply)


async def run_human_node(job: NodeJob, node: HumanNode) -> Succeeded:
    offered = _offered(node, job)
    fallback = node.default_action if node.default_action in offered else offered[0]
    pending: dict[str, JsonValue] = {
        "node_id": node.id,
        "prompt": render_template(node.prompt, job.data),
        "show": render_template(node.show, job.data) if node.show else None,
        "actions": list(offered),
        "wait_seconds": node.wait_seconds,
    }
    await DBOS.set_event_async(PENDING_EVENT, pending)
    answer = await await_reply(node, offered, pending)
    timed_out = answer is None
    reply = answer or HumanReply(action=fallback, value=node.default_value)
    await DBOS.set_event_async(PENDING_EVENT, None)
    output: dict[str, JsonValue] = {
        "action": reply.action,
        "value": reply.value,
        "branch": reply.action,
        "timed_out": timed_out,
    }
    return Succeeded(output=output)


def step_options(node: NodeBase, name: str, *, timed: bool = True) -> StepOptions:
    options = StepOptions(name=name)
    retry = node.retry
    if retry.max_attempts > 1:
        options["retries_allowed"] = True
        options["max_attempts"] = retry.max_attempts
        options["interval_seconds"] = retry.interval_seconds
        options["backoff_rate"] = retry.backoff_rate
    if timed and node.timeout_seconds is not None:
        options["timeout_seconds"] = node.timeout_seconds
    return options


async def inline_body(job: dict[str, JsonValue]) -> dict[str, JsonValue]:
    result = await execute_inline(NodeJob.model_validate(job))
    return result.model_dump(mode="json")


async def run_inline_step(job: NodeJob) -> dict[str, JsonValue]:
    options = step_options(job.node, f"{job.node.kind}:{job.node.id}")
    payload = job.model_dump(mode="json")
    return await DBOS.run_step_async(options, inline_body, payload)


async def host_body(job: dict[str, JsonValue]) -> dict[str, JsonValue]:
    result = await execute_host(NodeJob.model_validate(job))
    return result.model_dump(mode="json")


async def run_host_step(job: NodeJob) -> dict[str, JsonValue]:
    options = step_options(job.node, f"{job.node.kind}:{job.node.id}", timed=False)
    return await DBOS.run_step_async(options, host_body, job.model_dump(mode="json"))


async def run_node_job(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    job = NodeJob.model_validate(payload)
    node = job.node
    if job.on_host:
        return await run_host_step(job)
    if isinstance(node, HumanNode):
        return (await run_human_node(job, node)).model_dump(mode="json")
    if isinstance(node, WaitNode):
        await DBOS.sleep_async(node.seconds)
        return Succeeded(output={"waited": node.seconds}).model_dump(mode="json")
    if node.kind in ("llm", "tool"):
        return await run_inline_step(job)
    raise NodeFailedError(f"node {node.id} of kind {node.kind} cannot run as a child")


@DBOS.workflow()
async def node_workflow(payload: dict[str, JsonValue]) -> dict[str, JsonValue]:
    return await run_node_job(payload)


def litellm_models(settings: Settings) -> ModelFactory:
    key = settings.litellm_api_key.get_secret_value() if settings.litellm_api_key else "unset"

    def make(role: str) -> Model:
        provider = OpenAIProvider(base_url=settings.litellm_base_url, api_key=key)
        return OpenAIChatModel(role, provider=provider)

    return make
