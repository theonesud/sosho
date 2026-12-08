import type { JsonValue } from "../model/schema/json";
import type { EventStatus, RunEvent } from "../model/schema/run";
import type { PanelStatus } from "./status-badge";

export type NodeStatus = EventStatus | "pending";

export interface RunAvailability {
  readonly cancel: boolean;
  readonly resume: boolean;
}

export function availableActions(
  status: PanelStatus | null,
  dbosStatus: string | null = null,
): RunAvailability {
  const cancel = status === "running" || status === "waiting";
  const resume = status === "cancelled" || dbosStatus === "MAX_RECOVERY_ATTEMPTS_EXCEEDED";
  return { cancel, resume };
}

export interface Attempt {
  readonly attempt: number;
  readonly status: NodeStatus;
  readonly outputs: Readonly<Record<string, JsonValue>>;
  readonly error: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly steps: readonly string[];
  readonly text: string;
  readonly subRunId: string | null;
}

export interface RunData {
  readonly status: EventStatus | null;
  readonly error: string | null;
  readonly nodes: Readonly<Record<string, readonly Attempt[]>>;
}

export interface StreamState {
  readonly rootId: string;
  readonly lastSeq: number;
  readonly ended: boolean;
  readonly runs: Readonly<Record<string, RunData>>;
  readonly subRuns: Readonly<Record<string, { readonly runId: string; readonly nodeId: string }>>;
}

export type StreamAction =
  | { readonly type: "event"; readonly event: RunEvent }
  | { readonly type: "ended" }
  | { readonly type: "reopen" };

const MAX_STEPS = 200;
const TERMINAL: readonly EventStatus[] = ["done", "failed", "stopped", "not_run"];

export function initialStream(rootId: string): StreamState {
  return { rootId, lastSeq: 0, ended: false, runs: {}, subRuns: {} };
}

function blank(attempt: number): Attempt {
  return {
    attempt,
    status: "running",
    outputs: {},
    error: null,
    startedAt: null,
    finishedAt: null,
    steps: [],
    text: "",
    subRunId: null,
  };
}

function withAttempt(
  list: readonly Attempt[],
  attempt: number,
  change: (current: Attempt) => Attempt,
): readonly Attempt[] {
  const found = list.find((item) => item.attempt === attempt);
  const next = change(found ?? blank(attempt));
  const rest = list.filter((item) => item.attempt !== attempt);
  return [...rest, next].sort((a, b) => a.attempt - b.attempt);
}

function onProgress(current: Attempt, event: RunEvent): Attempt {
  if (event.kind === "agent_step") {
    const line = event.outputs.line;
    return typeof line === "string"
      ? { ...current, steps: [...current.steps, line].slice(-MAX_STEPS) }
      : current;
  }
  const text = event.outputs.text;
  return typeof text === "string" ? { ...current, text } : current;
}

function onStatus(current: Attempt, event: RunEvent): Attempt {
  const terminal = TERMINAL.includes(event.status);
  return {
    ...current,
    status: event.status,
    outputs: terminal || event.status === "waiting" ? event.outputs : current.outputs,
    error: event.error ?? (terminal ? null : current.error),
    startedAt: event.started_at ?? current.startedAt,
    finishedAt: terminal ? (event.finished_at ?? current.finishedAt) : null,
    subRunId: event.sub_run_id ?? current.subRunId,
  };
}

function applyToRun(run: RunData, event: RunEvent): RunData {
  if (event.node_id === null) {
    return { ...run, status: event.status, error: event.error ?? run.error };
  }
  const attempt = event.attempt ?? 1;
  const change = (current: Attempt) =>
    event.kind === "node_status" ? onStatus(current, event) : onProgress(current, event);
  const list = run.nodes[event.node_id] ?? [];
  return { ...run, nodes: { ...run.nodes, [event.node_id]: withAttempt(list, attempt, change) } };
}

function applyEvent(state: StreamState, event: RunEvent): StreamState {
  if (event.seq <= state.lastSeq) return state;
  const run = state.runs[event.run_id] ?? { status: null, error: null, nodes: {} };
  const subRuns =
    event.sub_run_id !== null && event.node_id !== null
      ? { ...state.subRuns, [event.sub_run_id]: { runId: event.run_id, nodeId: event.node_id } }
      : state.subRuns;
  return {
    ...state,
    lastSeq: event.seq,
    ended: false,
    subRuns,
    runs: { ...state.runs, [event.run_id]: applyToRun(run, event) },
  };
}

export function reduceStream(state: StreamState, action: StreamAction): StreamState {
  switch (action.type) {
    case "event":
      return applyEvent(state, action.event);
    case "ended":
      return { ...state, ended: true };
    case "reopen":
      return { ...state, ended: false };
  }
}

export function latestAttempt(run: RunData | undefined, nodeId: string): Attempt | undefined {
  return run?.nodes[nodeId]?.at(-1);
}

export function statusOf(run: RunData | undefined, nodeId: string): NodeStatus {
  const latest = latestAttempt(run, nodeId);
  if (latest) return latest.status;
  const status = run?.status ?? null;
  return status === null || status === "running" ? "pending" : "not_run";
}

export interface ScopeRun {
  readonly runId: string | null;
  readonly run: RunData | undefined;
  readonly idle: boolean;
}

const SETTLED: readonly NodeStatus[] = ["done", "failed", "stopped", "not_run"];

export function scopeRun(state: StreamState, frames: readonly string[]): ScopeRun {
  let runId: string | null = state.rootId;
  let run = state.runs[state.rootId];
  for (const frame of frames) {
    const attempt = latestAttempt(run, frame);
    const sub: string | null = attempt?.subRunId ?? null;
    if (sub === null) {
      const idle = attempt !== undefined && SETTLED.includes(attempt.status);
      return { runId: null, run: undefined, idle };
    }
    runId = sub;
    run = state.runs[sub];
  }
  return { runId, run, idle: false };
}

export function pathFrames(path: string): readonly string[] {
  return path.split("/").slice(0, -1);
}

export function pathNode(path: string): string {
  return path.split("/").at(-1) ?? path;
}

export function settledCount(state: StreamState): number {
  return Object.values(state.runs).reduce(
    (sum, data) =>
      sum +
      (data.status === "running" ? 0 : 1) +
      Object.values(data.nodes).reduce(
        (inner, list) => inner + list.filter((item) => item.status !== "running").length,
        0,
      ),
    0,
  );
}

export function anyWaiting(state: StreamState): boolean {
  return Object.values(state.runs).some((data) =>
    Object.values(data.nodes).some((list) => list.at(-1)?.status === "waiting"),
  );
}

export function isStreaming(state: StreamState, runId: string): boolean {
  return state.runs[runId]?.status === "running" || !state.ended;
}

export const lastSeqAfter = (last: number, event: { readonly seq: number }): number =>
  Math.max(last, event.seq);
