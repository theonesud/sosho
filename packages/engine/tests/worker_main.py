import asyncio
import os

from engine_support import test_tools
from sosho_engine.execution.nodes import litellm_models
from sosho_engine.host.worker import serve, worker_settings
from sosho_engine.spec.kinds import DEFAULT_QUEUES, QueueLimits, QueueName

slots = os.environ.get("SOSHO_TEST_HOST_SLOTS")
queues = dict(DEFAULT_QUEUES)
if slots is not None:
    queues[QueueName.HOST] = QueueLimits(
        global_concurrency=int(slots), worker_concurrency=int(slots)
    )

settings = worker_settings()
asyncio.run(serve(settings, litellm_models(settings), test_tools(), queues))
