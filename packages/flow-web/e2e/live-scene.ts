import type { Frame, Scene } from "./fixtures";

const TEXT = { kind: "text" };
const T0 = "2026-12-04T10:00:00.000Z";
const STEP_MS = 1200;

export const STEPS = [
  "read /etc/hostname",
  "grep beast /etc/hosts",
  "write /tmp/notes.txt",
  "bash uname -a",
];

export const TEXTS = [
  "Looking at the file",
  "Looking at the file and the hosts entry. The name",
  "Looking at the file and the hosts entry. The name is beast and the kernel is recent.",
];

function event(runId: string, seq: number, fields: Record<string, unknown>) {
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

function bot(runId: string, seq: number, kind: string, status: string, outputs: object = {}) {
  const done = status === "done";
  return event(runId, seq, {
    node_id: "bot",
    attempt: 1,
    kind,
    status,
    outputs,
    started_at: T0,
    finished_at: done ? "2026-12-04T10:00:09.000Z" : null,
  });
}

export function liveScene(): Scene {
  const runId = "e2e-live";
  const answer = "The host is beast.";
  const workflow = {
    id: "e2e_live",
    nodes: [
      {
        id: "start",
        title: "Start",
        inputs: [],
        outputs: [],
        fixed: {},
        type: "start",
        settings: {
          inputs: [{ name: "task", type: TEXT, required: true, default: null }],
          method: { kind: "manual" },
        },
      },
      {
        id: "bot",
        title: "Reader",
        inputs: [],
        outputs: [],
        fixed: {},
        type: "agent",
        settings: {
          role: "local-uncensored",
          system_prompt: "",
          prompt_base: null,
          user_prompt: "{task}",
          skills: [],
          tools: ["read"],
          output_fields: [],
        },
      },
      {
        id: "end",
        title: "End",
        inputs: [],
        outputs: [],
        fixed: {},
        type: "end",
        settings: { outputs: [{ name: "answer", type: TEXT }] },
      },
    ],
    wires: [
      { from_node: "start", from_port: "task", to_node: "bot", to_port: "task" },
      { from_node: "bot", from_port: "answer", to_node: "end", to_port: "answer" },
    ],
  };
  const frames: Frame[] = [
    { delay: 0, event: event(runId, 1, { kind: "run_status", status: "running" }) },
    {
      delay: 0,
      event: event(runId, 2, {
        node_id: "start",
        attempt: 1,
        kind: "node_status",
        status: "done",
        outputs: { task: "Read the hostname" },
        started_at: T0,
        finished_at: T0,
      }),
    },
    { delay: 0, event: bot(runId, 3, "node_status", "running") },
  ];
  let at = 3;
  STEPS.forEach((line, index) => {
    at += 1;
    frames.push({ delay: STEP_MS, event: bot(runId, at, "agent_step", "running", { line }) });
    const text = TEXTS[Math.min(index, TEXTS.length - 1)] ?? "";
    at += 1;
    frames.push({ delay: 100, event: bot(runId, at, "agent_text", "running", { text }) });
  });
  frames.push({ delay: STEP_MS, event: bot(runId, at + 1, "node_status", "done", { answer }) });
  frames.push({
    delay: 0,
    event: event(runId, at + 2, { kind: "run_status", status: "done" }),
  });
  return { workflowId: "e2e_live", runId, workflow, frames, nodeRuns: [], status: "running" };
}
