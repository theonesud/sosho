export interface Frame {
  readonly delay: number;
  readonly event: Record<string, unknown>;
}

export interface Scene {
  readonly workflowId: string;
  readonly runId: string;
  readonly workflow: Record<string, unknown>;
  readonly frames: readonly Frame[];
  readonly nodeRuns: readonly Record<string, unknown>[];
  readonly status: string;
  readonly subs?: readonly { readonly id: string; readonly workflow: Record<string, unknown> }[];
}

const TEXT = { kind: "text" };
const LIST = { kind: "list", item: TEXT };
const T0 = "2026-12-04T10:00:00.000Z";
const T1 = "2026-12-04T10:00:01.000Z";

function node(id: string, type: string, settings: unknown, extra: object = {}) {
  return { id, title: id, inputs: [], outputs: [], fixed: {}, type, settings, ...extra };
}

function start(inputs: readonly string[]) {
  const fields = inputs.map((name) => ({ name, type: TEXT, required: true, default: null }));
  return node(
    "start",
    "start",
    { inputs: fields, method: { kind: "manual" } },
    { outputs: fields },
  );
}

function end(outputs: readonly string[]) {
  const ports = outputs.map((name) => ({ name, type: LIST, required: true, default: null }));
  return node(
    "end",
    "end",
    { outputs: outputs.map((name) => ({ name, type: LIST })) },
    { inputs: ports },
  );
}

function wire(from: string, fromPort: string, to: string, toPort: string) {
  return { from_node: from, from_port: fromPort, to_node: to, to_port: toPort };
}

let counter = 0;

function seq(runId: string, fields: Record<string, unknown>): Record<string, unknown> {
  counter += 1;
  return {
    seq: counter,
    run_id: runId,
    node_id: null,
    attempt: null,
    outputs: {},
    error: null,
    sub_run_id: null,
    started_at: null,
    finished_at: null,
    ...fields,
  };
}

function nodeEvent(runId: string, nodeId: string, status: string, outputs: object = {}) {
  const done = status === "done";
  return seq(runId, {
    node_id: nodeId,
    attempt: 1,
    kind: "node_status",
    status,
    outputs,
    started_at: T0,
    finished_at: done ? T1 : null,
  });
}

function nodeRun(runId: string, nodeId: string, inputs: object, outputs: object) {
  return {
    id: `${runId}:${nodeId}:1`,
    run_id: runId,
    node_id: nodeId,
    attempt: 1,
    status: "done",
    inputs,
    outputs,
    error: null,
    usage: null,
    sub_run_id: null,
    started_at: T0,
    finished_at: T1,
  };
}

export function staticScene(): Scene {
  const runId = "e2e-static";
  const longText = "This is a long second item. ".repeat(6);
  const text = (name: string) => ({ name, type: TEXT, required: true, default: null });
  const lst = node(
    "lst",
    "function",
    { item: "make_list", settings: { item_type: TEXT, count: 2 } },
    {
      inputs: [text("item1"), text("item2")],
      outputs: [{ name: "list", type: LIST, required: true, default: null }],
    },
  );
  const workflow = {
    id: "e2e_static",
    nodes: [start(["topic", "other"]), lst, end(["items"])],
    wires: [
      wire("start", "topic", "lst", "item1"),
      wire("start", "other", "lst", "item2"),
      wire("lst", "list", "end", "items"),
    ],
  };
  const topics = { topic: "otters", other: longText };
  const list = ["otters", longText];
  const events = [
    seq(runId, { kind: "run_status", status: "running", started_at: T0 }),
    nodeEvent(runId, "start", "done", topics),
    nodeEvent(runId, "lst", "done", { list }),
    nodeEvent(runId, "end", "done", {}),
    seq(runId, { kind: "run_status", status: "done", finished_at: T1 }),
  ];
  return {
    workflowId: "e2e_static",
    runId,
    workflow,
    frames: events.map((event) => ({ delay: 0, event })),
    nodeRuns: [
      nodeRun(runId, "start", topics, topics),
      nodeRun(runId, "lst", { item1: "otters", item2: longText }, { list }),
      nodeRun(runId, "end", { items: list }, {}),
    ],
    status: "done",
  };
}
