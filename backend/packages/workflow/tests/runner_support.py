import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

from dbos import DBOS, DBOSConfig
from pydantic import JsonValue

from backend.database.workflow.library import LibraryStore
from backend.database.workflow.store import WorkflowStore
from backend.packages.workflow.domain.derive import Derived, derive_workflow
from backend.packages.workflow.domain.nodes import (
    EndNode,
    EndSettings,
    FunctionNode,
    FunctionSettings,
    Node,
    StartNode,
    StartSettings,
    Wire,
    Workflow,
)
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.signatures import Resolver
from backend.packages.workflow.domain.types import (
    NamedType,
    NumberType,
    ObjectType,
    TextType,
)
from backend.packages.workflow.engine import context as engine_context
from backend.packages.workflow.engine.context import EngineContext
from backend.packages.workflow.engine.routing import HOST_QUEUE
from backend.packages.workflow.engine.stores import VersionStore
from backend.packages.workflow.host.executors import host_executors
from backend.packages.workflow.host.settings import HostSettings
from backend.packages.workflow.library.resolver import LibraryResolver
from backend.runtime.dbos_boot import register_host_queue

TEXT = TextType()
NUMBER = NumberType()
PERSON = ObjectType(fields=[NamedType(name="name", type=TEXT), NamedType(name="age", type=NUMBER)])
RESOLVER = LibraryResolver()


def function(node_id: str, item: str, settings: dict[str, JsonValue], **fixed: JsonValue) -> Node:
    return FunctionNode(
        id=node_id, settings=FunctionSettings(item=item, settings=settings), fixed=fixed
    )


def convert(node_id: str, source: str, target: str) -> Node:
    return function(node_id, "convert_type", {"source": source, "target": target})


def wire(source: str, port: str, target: str, to_port: str) -> Wire:
    return Wire(from_node=source, from_port=port, to_node=target, to_port=to_port)


def build(
    workflow_id: str, nodes: list[Node], wires: list[Wire], resolver: Resolver = RESOLVER
) -> Workflow:
    for node in nodes:
        node.title = node.title or node.id
    workflow = Workflow(id=workflow_id, nodes=nodes, wires=wires)
    for node, derived in derive_workflow(workflow, resolver).items():
        assert isinstance(derived, Derived)
        found = next(n for n in workflow.nodes if n.id == node)
        found.inputs, found.outputs = derived.inputs, derived.outputs
    return workflow


def start_node(*ports: Port) -> Node:
    return StartNode(id="start", settings=StartSettings(inputs=list(ports)))


def end_node() -> Node:
    return EndNode(id="end", settings=EndSettings())


def main_workflow(narrow: bool = False) -> Workflow:
    fixed: dict[str, JsonValue] = {} if narrow else {"item2": "Hello {name}"}
    nodes = [
        start_node(
            Port(name="person", type=PERSON),
            Port(name="topic", type=TEXT),
            Port(name="name", type=TEXT, default="world"),
        ),
        function(
            "pack",
            "make_list",
            {"item_type": {"kind": "text"}, "count": 1 if narrow else 2},
            **fixed,
        ),
        convert("conv", "number", "text"),
        end_node(),
    ]
    wires = [
        wire("start", "topic", "pack", "item1"),
        wire("start", "person.age", "conv", "value"),
        wire("pack", "list", "end", "list"),
        wire("conv", "result", "end", "result"),
    ]
    if not narrow:
        wires.append(wire("start", "name", "pack", "name"))
    return build("main", nodes, wires)


def failing_workflow() -> Workflow:
    nodes = [
        start_node(Port(name="word", type=TEXT), Port(name="num", type=NUMBER)),
        convert("bad", "text", "number"),
        convert("after", "number", "text"),
        convert("good", "number", "text"),
        end_node(),
    ]
    wires = [
        wire("start", "word", "bad", "value"),
        wire("bad", "result", "after", "value"),
        wire("start", "num", "good", "value"),
        wire("after", "result", "end", "result"),
    ]
    return build("failing", nodes, wires)


def optional_start_workflow() -> Workflow:
    item: dict[str, JsonValue] = {"item_type": {"kind": "text"}, "count": 2}
    nodes = [
        start_node(Port(name="word", type=TEXT), Port(name="note", type=TEXT, default="")),
        function("pack", "make_list", item),
        end_node(),
    ]
    wires = [wire("start", "word", "pack", "item1"), wire("start", "note", "pack", "item2")]
    return build("optional", nodes, wires)


POLL_SECONDS = 0.01


def install_store(store: WorkflowStore) -> None:
    engine_context.install(
        EngineContext(
            HostSettings(),
            store,
            VersionStore(store.engine),
            LibraryStore(store.engine),
            host_executors(),
        )
    )


@asynccontextmanager
async def workflow_runtime(
    folder: Path, url: str | None = None, listen_host: bool = False
) -> AsyncGenerator[WorkflowStore]:
    url = url or f"sqlite:///{folder / 'workflow.sqlite'}"
    store = WorkflowStore(url)
    store.create_tables()
    install_store(store)
    config: DBOSConfig = {
        "name": "sosho-workflow-test",
        "system_database_url": url,
        "application_version": "test",
        "log_level": "WARNING",
        "run_migrations": True,
        "notification_listener_polling_interval_sec": POLL_SECONDS,
    }
    DBOS.destroy()
    DBOS(config=config)
    if listen_host:
        DBOS.listen_queues([HOST_QUEUE])
    await asyncio.to_thread(DBOS.launch)
    await register_host_queue(4, POLL_SECONDS)
    try:
        yield store
    finally:
        await asyncio.to_thread(DBOS.destroy)
        store.close()
