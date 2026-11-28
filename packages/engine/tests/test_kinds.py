import re
from typing import get_args

import pytest
from pydantic import ValidationError
from sosho_engine.settings import Settings
from sosho_engine.spec import catalog
from sosho_engine.spec.kinds import (
    DEFAULT_QUEUES,
    IDENTIFIER,
    KIND_INFO,
    KIND_REGISTRY,
    NODE_CLASSES,
    PI_ROLES,
    QUEUE_KINDS,
    RETRY_KINDS,
    TIMEOUT_KINDS,
    HumanAction,
    NodeKind,
    OnStatus,
    PiRole,
    QueueName,
    TriggerMode,
)
from sosho_engine.spec.models import Edge, WorkflowDraft
from sosho_memory import NodeKind as MemoryNodeKind


def test_registry_has_one_row_for_each_node_kind() -> None:
    assert set(KIND_REGISTRY) == set(get_args(NodeKind))
    for kind, row in KIND_REGISTRY.items():
        assert NODE_CLASSES[kind] is row.model
        assert row.model.model_fields["kind"].default == kind
        assert KIND_INFO[kind] == (row.title, row.description)


def test_kind_sets_derive_from_the_registry() -> None:
    assert {"llm", "agent", "skill", "tool"} == QUEUE_KINDS
    assert TIMEOUT_KINDS == QUEUE_KINDS
    assert {"llm", "agent", "skill", "tool", "router", "join"} == RETRY_KINDS


def test_queue_names_and_limits_come_from_one_enum() -> None:
    assert {queue.value for queue in QueueName} == {"cloud-io", "host-browser", "host"}
    assert set(DEFAULT_QUEUES) == set(QueueName)
    node = {"id": "a", "kind": "tool", "tool": "echo", "queue": "host-browser"}
    draft = {"name": "x", "nodes": [node], "entry": "a"}
    assert WorkflowDraft.model_validate(draft).nodes[0].queue is QueueName.HOST_BROWSER
    with pytest.raises(ValidationError, match="queue local-gpu does not exist"):
        WorkflowDraft.model_validate({**draft, "nodes": [{**node, "queue": "local-gpu"}]})


def test_pi_roles_are_shared_with_the_settings() -> None:
    assert {role.value for role in PiRole} == PI_ROLES
    assert set(Settings.model_fields["gpu_roles"].default) <= PI_ROLES


def test_shared_constants_are_defined_once() -> None:
    assert re.match(IDENTIFIER, "a-b_1")
    assert get_args(HumanAction) == ("approve", "reject", "input", "edit")
    assert get_args(TriggerMode) == ("manual", "cron", "webhook", "workflow_finished")
    assert get_args(OnStatus) == ("succeeded", "failed", "any")
    assert Edge.model_fields["source"].annotation is str


def test_catalog_kind_schemas_are_built_once_at_import() -> None:
    first = catalog.build_catalog(catalog.builtin_tools(), [], DEFAULT_QUEUES)
    second = catalog.build_catalog(catalog.builtin_tools(), ["s"], DEFAULT_QUEUES)
    assert [entry.kind for entry in first.kinds] == list(KIND_REGISTRY)
    assert all(a is b for a, b in zip(first.kinds, second.kinds, strict=True))
    assert first.queues == DEFAULT_QUEUES
    assert first.pi_roles == sorted(PI_ROLES)


def test_memory_node_kind_has_its_own_name() -> None:
    names = vars(catalog)
    assert "NodeKind" not in names
    assert names["MemoryNodeKind"] is MemoryNodeKind
