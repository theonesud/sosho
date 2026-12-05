import type { Frame, Scene } from "./fixtures";
import { liveScene } from "./live-scene";

const TEXT = { kind: "text" };
const PORT = (name: string) => ({ name, type: TEXT, required: true, default: null });
const ROOT = "e2e-frame";
const SUB_RUN = "e2e-frame-sub";
const SUB_ID = "e2e_sub";

function node(id: string, type: string, settings: object, extra: object) {
  return { id, title: id, inputs: [], outputs: [], fixed: {}, type, settings, ...extra };
}

function rootWorkflow() {
  return {
    id: "e2e_frame",
    nodes: [
      node(
        "start",
        "start",
        { inputs: [PORT("task")], method: { kind: "manual" } },
        { outputs: [PORT("task")] },
      ),
      node(
        "sub",
        "workflow",
        { workflow_id: SUB_ID, version: 1 },
        { title: "Reader flow", inputs: [PORT("task")], outputs: [PORT("answer")] },
      ),
      node(
        "end",
        "end",
        { outputs: [{ name: "answer", type: TEXT }] },
        { inputs: [PORT("answer")] },
      ),
    ],
    wires: [
      { from_node: "start", from_port: "task", to_node: "sub", to_port: "task" },
      { from_node: "sub", from_port: "answer", to_node: "end", to_port: "answer" },
    ],
  };
}

function plain(seq: number, runId: string, fields: Record<string, unknown>) {
  return {
    seq,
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

export function frameScene(): Scene {
  const inner = liveScene();
  const head: Frame[] = [
    { delay: 0, event: plain(1, ROOT, { kind: "run_status", status: "running" }) },
    {
      delay: 0,
      event: plain(2, ROOT, {
        node_id: "start",
        attempt: 1,
        kind: "node_status",
        status: "done",
        outputs: { task: "Read the hostname" },
      }),
    },
    {
      delay: 0,
      event: plain(3, ROOT, {
        node_id: "sub",
        attempt: 1,
        kind: "node_status",
        status: "running",
        sub_run_id: SUB_RUN,
      }),
    },
  ];
  const nested: Frame[] = inner.frames.map((frame, index) => ({
    delay: frame.delay,
    event: { ...frame.event, seq: 4 + index, run_id: SUB_RUN },
  }));
  const at = 4 + nested.length;
  const tail: Frame[] = [
    {
      delay: 0,
      event: plain(at, ROOT, {
        node_id: "sub",
        attempt: 1,
        kind: "node_status",
        status: "done",
        outputs: { answer: "The host is beast." },
        sub_run_id: SUB_RUN,
      }),
    },
    { delay: 0, event: plain(at + 1, ROOT, { kind: "run_status", status: "done" }) },
  ];
  return {
    workflowId: "e2e_frame",
    runId: ROOT,
    workflow: rootWorkflow(),
    frames: [...head, ...nested, ...tail],
    nodeRuns: [],
    status: "running",
    subs: [{ id: SUB_ID, workflow: inner.workflow }],
  };
}
