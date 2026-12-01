from engine_support import Api, dig, publish, run_to_end
from flows import draft, edge, tool, trigger, unique
from pydantic import JsonValue
from sosho_engine.host.pi import PiTrace, build_output, llm_output
from sosho_engine.spec.catalog import KIND_OUTPUTS
from sosho_engine.spec.kinds import AgentNode, LlmNode

NODE_IDS = {
    "router": "gate",
    "join": "meet",
    "wait": "nap",
    "human": "ask",
    "map": "fan",
    "subworkflow": "inner",
}


def _child(api: Api) -> str:
    wid = unique("kochild")
    nodes: list[JsonValue] = [trigger(), tool("one", "echo", value=1)]
    publish(api, draft(nodes, [edge("start", "one")]), wid)
    return wid


def test_kind_outputs_match_the_keys_the_executors_produce(api: Api) -> None:
    child = _child(api)
    branches: list[JsonValue] = [{"name": "a", "when": {"path": "input", "op": "exists"}}]
    nodes: list[JsonValue] = [
        trigger(),
        {"id": "gate", "kind": "router", "branches": branches},
        tool("side", "echo", value=1),
        {"id": "meet", "kind": "join"},
        {"id": "nap", "kind": "wait", "seconds": 0.1},
        {
            "id": "ask",
            "kind": "human",
            "prompt": "ok?",
            "actions": ["approve"],
            "default_action": "approve",
            "wait_seconds": 0.5,
        },
        {"id": "fan", "kind": "map", "items": "input.names", "workflow_id": child, "version": 1},
        {"id": "inner", "kind": "subworkflow", "workflow_id": child, "version": 1},
    ]
    targets = ["gate", "side", "meet", "nap", "ask", "fan", "inner"]
    edges: list[JsonValue] = [edge("start", target) for target in targets]
    edges.append(edge("side", "meet"))
    wid = unique("kind")
    publish(api, draft(nodes, edges), wid)
    detail = run_to_end(api, wid, {"names": ["a"]})
    assert dig(detail, "summary", "status") == "succeeded"
    produced: dict[str, list[str]] = {}
    for kind, node_id in NODE_IDS.items():
        output = dig(detail, "output", "output", node_id)
        assert isinstance(output, dict), kind
        produced[kind] = sorted(output)
    assert produced == {kind: sorted(KIND_OUTPUTS[kind]) for kind in NODE_IDS}
    assert KIND_OUTPUTS["tool"] == []


def test_agent_and_llm_builders_produce_the_cataloged_keys() -> None:
    trace = PiTrace(turns=1, text='{"a": 1}', ended=True)
    agent = AgentNode.model_validate(
        {"id": "ag", "kind": "agent", "role": "main", "prompt": "hi", "skills": ["alpha"]}
    )
    assert set(build_output(trace, agent, 0.0, "/work")) == set(KIND_OUTPUTS["agent"])
    plain = LlmNode.model_validate({"id": "lm", "kind": "llm", "role": "main", "prompt": "hi"})
    assert set(llm_output('{"a": 1}', plain)) == {"text", "role"}
    assert set(build_output(trace, plain, 0.0, "/work")) == {"text", "role"}
    structured = plain.model_copy(update={"json_output": True})
    assert set(llm_output('{"a": 1}', structured)) == {"text", "role", "data"}
    assert set(KIND_OUTPUTS["llm"]) == {"text", "role", "data"}
