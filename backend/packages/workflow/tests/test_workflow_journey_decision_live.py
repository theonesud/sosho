import asyncio
from pathlib import Path

import pytest
from agent_fixtures import agent
from live_agent_steps import with_ports
from live_host import live_host, run_node
from live_rows import rows_left
from live_support import new_prefix
from pydantic import SecretStr

from backend.packages.workflow.domain.errors import NodeError
from backend.packages.workflow.domain.types import ChoiceType, NamedType
from backend.packages.workflow.host.agent.decision import DirectRequest, call_litellm
from backend.packages.workflow.host.agent.prompts import parse_outputs, response_format

pytestmark = pytest.mark.live
ROLE = "decision"
FIELD = NamedType(name="verdict", type=ChoiceType(options=["yes", "no"]))
QUESTION = "Is water wet? Answer with yes or no."


def test_decision_journey(tmp_path: Path) -> None:
    prefix = new_prefix()
    run_id = f"{prefix}-choice"
    with live_host(tmp_path) as (store, settings):
        node = agent(ROLE, [FIELD], user_prompt=QUESTION)
        record = run_node(run_id, with_ports(node, [], [FIELD]), {})
        assert record.status == "done", record.error
        assert record.outputs["verdict"] in {"yes", "no"}
        assert record.usage is not None
        assert record.usage.total_tokens > 0

        request = DirectRequest(ROLE, "", QUESTION, response_format([FIELD]))
        result = asyncio.run(call_litellm(settings, request))
        assert parse_outputs(result.text, [FIELD], "verdict")["verdict"] in {"yes", "no"}
        assert result.usage is not None
        assert result.usage.total_tokens > 0
        assert result.usage.cost in (None, 0.0)

        wrong = settings.model_copy(update={"litellm_api_key": SecretStr("wrong-key")})
        with pytest.raises(NodeError, match=r"LiteLLM answered 400: .*No connected db"):
            asyncio.run(call_litellm(wrong, request))

        store.forget_runs([run_id])
        assert store.read_run(run_id) is None
    assert rows_left(prefix, []) == {}
