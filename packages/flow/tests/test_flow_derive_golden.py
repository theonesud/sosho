import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import TypeAdapter
from sosho_flow.derive import Derived, derive_ports
from sosho_flow.functions import LibraryResolver
from sosho_flow.model import Node
from sosho_flow.problems import Problem
from sosho_flow.resolver import FunctionSignature, InMemoryResolver, WorkflowSignature
from sosho_flow.settings import Port

GOLDEN = Path(__file__).parent / "golden" / "derive_cases.json"
CASES: list[dict[str, Any]] = json.loads(GOLDEN.read_text(encoding="utf-8"))["cases"]
NODE = TypeAdapter(Node)


def _ports(raw: list[dict[str, Any]]) -> list[Port]:
    return [Port.model_validate(item) for item in raw]


def _resolver(case: dict[str, Any]) -> LibraryResolver:
    known = InMemoryResolver()
    for item, sig in case["functions"].items():
        known.functions[item] = FunctionSignature(
            _ports(sig["inputs"]),
            _ports(sig["outputs"]),
            sig.get("problems", []),
            sig.get("template_settings", []),
        )
    for flow in case["workflows"]:
        key = (flow["id"], flow["version"])
        known.workflows[key] = WorkflowSignature(_ports(flow["inputs"]), _ports(flow["outputs"]))
    return LibraryResolver(known)


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_derive_ports_matches_golden_case(case: dict[str, Any]) -> None:
    result = derive_ports(NODE.validate_python(case["node"]), _resolver(case))
    expect = case["expect"]
    if "problem" in expect:
        assert isinstance(result, Problem)
        assert {"code": result.code, "message": result.message} == expect["problem"]
        return
    assert isinstance(result, Derived)
    assert [p.model_dump(mode="json") for p in result.inputs] == expect["inputs"]
    assert [p.model_dump(mode="json") for p in result.outputs] == expect["outputs"]
    assert result.conflicts == expect["conflicts"]
