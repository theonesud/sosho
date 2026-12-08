from collections.abc import Collection, Mapping
from dataclasses import dataclass, field

from pydantic import JsonValue

from backend.packages.workflow.domain.derive import signature_of
from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.domain.signatures import (
    FunctionSignature,
    Resolver,
    WorkflowSignature,
)
from backend.packages.workflow.domain.types import ValueType
from backend.packages.workflow.library.code.ids import is_code_item
from backend.packages.workflow.library.code.source import CodeLookup, code_signature
from backend.packages.workflow.library.registry import LIBRARY


@dataclass
class InMemoryResolver:
    functions: dict[str, FunctionSignature] = field(default_factory=dict[str, FunctionSignature])
    workflows: dict[tuple[str, int | None], WorkflowSignature] = field(
        default_factory=dict[tuple[str, int | None], WorkflowSignature]
    )

    def function(
        self,
        item_id: str,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType] | None = None,
        typed: Collection[str] = (),
    ) -> FunctionSignature | None:
        del settings, wired, typed
        return self.functions.get(item_id)

    def workflow(self, workflow_id: str, version: int | None) -> WorkflowSignature | None:
        return self.workflows.get((workflow_id, version))

    def add_workflow(self, workflow: Workflow, version: int) -> None:
        self.workflows[(workflow.id, version)] = signature_of(workflow, LibraryResolver(self))


def _no_code(item_id: str, version: int) -> str | None:
    del item_id, version
    return None


class LibraryResolver:
    def __init__(self, fallback: Resolver | None = None, code: CodeLookup = _no_code) -> None:
        self._fallback = fallback
        self._code = code

    def function(
        self,
        item_id: str,
        settings: dict[str, JsonValue],
        wired: Mapping[str, ValueType] | None = None,
        typed: Collection[str] = (),
    ) -> FunctionSignature | None:
        if is_code_item(item_id):
            return code_signature(item_id, settings, self._code)
        item = LIBRARY.get(item_id)
        if item is not None:
            return item.signature(settings, wired, typed)
        return self._fallback.function(item_id, settings, wired, typed) if self._fallback else None

    def workflow(self, workflow_id: str, version: int | None) -> WorkflowSignature | None:
        return self._fallback.workflow(workflow_id, version) if self._fallback else None
