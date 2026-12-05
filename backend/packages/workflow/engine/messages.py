from dbos import DBOS, StepOptions
from pydantic import JsonValue

DONE_TOPIC = "node_done"
HUMAN_TOPIC = "human_reply"
RECV_SECONDS = 86_400.0


def step(name: str) -> StepOptions:
    return StepOptions(name=name)


async def receive(topic: str) -> dict[str, JsonValue]:
    raw = None
    while raw is None:
        raw = await DBOS.recv_async(topic, timeout_seconds=RECV_SECONDS)
    return raw
