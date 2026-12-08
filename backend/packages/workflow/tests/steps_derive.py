import json
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter

from backend.packages.workflow.domain.derive import Derived, derive_ports
from backend.packages.workflow.domain.derived import Feed
from backend.packages.workflow.domain.nodes import Node, Wire
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import Problem
from backend.packages.workflow.domain.signatures import FunctionSignature, WorkflowSignature
from backend.packages.workflow.domain.types import ValueType
from backend.packages.workflow.library.resolver import InMemoryResolver, LibraryResolver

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
        )
    for child in case["workflows"]:
        key = (child["id"], child["version"])
        known.workflows[key] = WorkflowSignature(_ports(child["inputs"]), _ports(child["outputs"]))
    return LibraryResolver(known)


def _feeds(case: dict[str, Any]) -> list[Feed]:
    return [
        Feed(
            Wire(from_node="src", from_port=item["name"], to_node="n1", to_port=item["name"]),
            TypeAdapter(ValueType).validate_python(item["type"]),
        )
        for item in case["feeds"]
    ]


def derive_matches_golden_case(case: dict[str, Any]) -> None:
    result = derive_ports(NODE.validate_python(case["node"]), _resolver(case), _feeds(case))
    expect = case["expect"]
    if "problem" in expect:
        assert isinstance(result, Problem)
        assert {"code": result.code, "message": result.message} == expect["problem"]
        return
    assert isinstance(result, Derived)
    assert [p.model_dump(mode="json") for p in result.inputs] == expect["inputs"]
    assert [p.model_dump(mode="json") for p in result.outputs] == expect["outputs"]
    assert result.conflicts == expect["conflicts"]


def step_derive_ports_matches_every_golden_case() -> None:
    assert CASES
    for case in CASES:
        derive_matches_golden_case(case)
