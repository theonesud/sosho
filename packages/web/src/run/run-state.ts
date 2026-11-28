import type {
  JsonObject,
  JsonValue,
  PendingHuman,
  RunDetail,
  RunEvent,
  StepSummary,
} from "../api/schema";
import { isJsonObject, isJsonValue, isRecord, type RunStatus } from "../api/schema";

export type NodeStatus = RunStatus | "skipped";

export interface RunState {
  readonly detail: RunDetail | null;
  readonly events: readonly RunEvent[];
}

export type RunAction =
  | { readonly type: "reset" }
  | { readonly type: "clearEvents" }
  | { readonly type: "detail"; readonly detail: RunDetail }
  | { readonly type: "event"; readonly event: RunEvent };

export const initialRunState: RunState = { detail: null, events: [] };

const TERMINAL: ReadonlySet<RunStatus> = new Set(["succeeded", "failed", "cancelled"]);
const SNAPSHOT_NAMES: Readonly<Record<string, NodeStatus>> = {
  done: "succeeded",
  running: "running",
  skipped: "skipped",
  pending: "pending",
};

export const isTerminal = (status: RunStatus | null): boolean =>
  status !== null && TERMINAL.has(status);

const sameEvent = (a: RunEvent, b: RunEvent): boolean => a.attempt === b.attempt && a.seq === b.seq;

function insertEvent(events: readonly RunEvent[], event: RunEvent): readonly RunEvent[] {
  if (events.some((item) => sameEvent(item, event))) return events;
  return [...events, event].sort((a, b) => a.attempt - b.attempt || a.seq - b.seq);
}

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case "reset":
      return initialRunState;
    case "clearEvents":
      return { ...state, events: [] };
    case "detail":
      return { ...state, detail: action.detail };
    case "event":
      return { ...state, events: insertEvent(state.events, action.event) };
  }
}

interface NodeMark {
  readonly status: NodeStatus;
  readonly attempt: number;
}

function snapshotNodes(detail: RunDetail | null): Map<string, NodeMark> {
  const nodes = new Map<string, NodeMark>();
  for (const [id, value] of Object.entries(detail?.progress?.nodes ?? {})) {
    nodes.set(id, { status: SNAPSHOT_NAMES[value.status] ?? "pending", attempt: value.attempt });
  }
  return nodes;
}

function eventStatus(event: RunEvent): NodeStatus | null {
  if (event.type === "node_started") return "running";
  if (event.type === "node_finished") return "succeeded";
  if (event.type === "node_failed") return "failed";
  return null;
}

function foldEvents(events: readonly RunEvent[]): Map<string, NodeMark> {
  const folded = new Map<string, NodeMark>();
  for (const event of events) {
    const status = eventStatus(event);
    if (status !== null && "node" in event)
      folded.set(event.node, { status, attempt: event.attempt });
  }
  return folded;
}

export function runStatus(state: RunState): RunStatus | null {
  const reported = state.detail?.summary.status ?? null;
  if (reported === "running" && (state.detail?.pending_human.length ?? 0) > 0) return "waiting";
  return reported;
}

export function nodeStatuses(state: RunState): ReadonlyMap<string, NodeStatus> {
  const snapshot = snapshotNodes(state.detail);
  const folded = foldEvents(state.events);
  const overall = runStatus(state);
  const result = new Map<string, NodeStatus>();
  for (const id of new Set([...snapshot.keys(), ...folded.keys()])) {
    const fromSnapshot = snapshot.get(id);
    const fromEvents = folded.get(id);
    if (fromSnapshot === undefined) result.set(id, fromEvents?.status ?? "pending");
    else if (fromEvents === undefined || fromSnapshot.attempt > fromEvents.attempt) {
      result.set(id, fromSnapshot.status);
    } else result.set(id, fromEvents.status);
  }
  for (const pending of state.detail?.pending_human ?? []) {
    if (!isTerminal(overall)) result.set(pending.node_id, "waiting");
  }
  if (isTerminal(overall)) {
    for (const [id, status] of result) {
      if (status === "running" || status === "waiting") {
        result.set(id, overall === "succeeded" ? "succeeded" : "cancelled");
      }
    }
  }
  return result;
}

export function unexplained(state: RunState, event: RunEvent): boolean {
  if (state.detail === null) return true;
  if (event.type === "run_started" || event.type === "run_finished") return false;
  return !snapshotNodes(state.detail).has(event.node);
}

export interface RunAvailability {
  readonly cancel: boolean;
  readonly resume: boolean;
  readonly fork: boolean;
}

export function availableActions(
  status: RunStatus | null,
  dbosStatus: string | null = null,
): RunAvailability {
  const cancel = status === "pending" || status === "running" || status === "waiting";
  const resume = status === "cancelled" || dbosStatus === "MAX_RECOVERY_ATTEMPTS_EXCEEDED";
  return { cancel, resume, fork: isTerminal(status) };
}

export interface NodeStep {
  readonly output: JsonValue | undefined;
  readonly error: string | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}

const INLINE = /^(llm|tool|router|join):(.+)$/;
const RESULT_STEP = "DBOS.getResult";

function unwrap(output: JsonValue): JsonValue | undefined {
  if (isRecord(output) && "output" in output) {
    const inner = output.output;
    return isJsonValue(inner) ? inner : undefined;
  }
  return output === null ? undefined : output;
}

function stepOf(runId: string, nodeId: string, steps: readonly StepSummary[]): NodeStep | null {
  const own = steps.filter((step) => step.name.match(INLINE)?.[2] === nodeId);
  const prefix = `${runId}:${nodeId}:`;
  const children = steps.filter((step) => step.child_run_id?.startsWith(prefix));
  const inline = own.at(-1);
  const result = children.findLast((step) => step.name === RESULT_STEP);
  const launch = children.findLast((step) => step.name !== RESULT_STEP);
  if (inline && (!result || inline.step > result.step)) {
    return {
      output: unwrap(inline.output),
      error: inline.error,
      startedAt: inline.started_at,
      completedAt: inline.completed_at,
    };
  }
  if (!result && !launch) return null;
  return {
    output: result ? unwrap(result.output) : undefined,
    error: result?.error ?? launch?.error ?? null,
    startedAt: launch?.started_at ?? result?.started_at ?? null,
    completedAt: result?.completed_at ?? null,
  };
}

export const nodeStep = (detail: RunDetail | null, nodeId: string): NodeStep | null =>
  detail === null ? null : stepOf(detail.summary.run_id, nodeId, detail.steps);

export function failureOf(state: RunState, nodeId: string): string | null {
  const event = state.events.findLast(
    (item) => item.type === "node_failed" && item.node === nodeId,
  );
  if (event?.type === "node_failed") return event.error;
  return nodeStep(state.detail, nodeId)?.error ?? null;
}

export const pendingFor = (state: RunState, nodeId: string): PendingHuman | null =>
  state.detail?.pending_human.find((item) => item.node_id === nodeId) ?? null;

export function forkTarget(
  state: RunState,
  statuses: ReadonlyMap<string, NodeStatus>,
  selected: string | null,
  triggerIds: ReadonlySet<string>,
): string | null {
  const ran = (id: string) => {
    const status = statuses.get(id);
    return !triggerIds.has(id) && (status === "succeeded" || status === "failed");
  };
  if (selected !== null && ran(selected)) return selected;
  const failed = [...statuses].find(([, status]) => status === "failed");
  if (failed) return failed[0];
  const last = state.events.findLast((event) => event.type === "node_finished" && ran(event.node));
  return last?.type === "node_finished" ? last.node : null;
}

export type ParsedInput =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly message: string };

export function parseRunInput(text: string): ParsedInput {
  if (text.trim() === "") return { ok: true, value: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (caught) {
    return { ok: false, message: caught instanceof Error ? caught.message : "Invalid JSON." };
  }
  if (!isJsonObject(parsed)) return { ok: false, message: "The input must be a JSON object." };
  return { ok: true, value: parsed };
}

export interface FetchTicket {
  readonly runId: string | null;
  readonly generation: number;
}

export const isCurrentTicket = (ticket: FetchTicket, current: FetchTicket): boolean =>
  ticket.runId !== null &&
  ticket.runId === current.runId &&
  ticket.generation === current.generation;

export function reconcileSent(
  sent: ReadonlySet<string>,
  detail: RunDetail | null,
): ReadonlySet<string> {
  if (detail === null) return sent;
  const listed = new Set(detail.pending_human.map((item) => item.run_id));
  const kept = [...sent].filter((id) => listed.has(id));
  return kept.length === sent.size ? sent : new Set(kept);
}

export interface Expansions {
  readonly ids: readonly string[];
  readonly handled: ReadonlySet<string>;
}

export function expansionsFor(
  handled: ReadonlySet<string>,
  runId: string,
  pending: readonly { readonly node_id: string }[],
): Expansions {
  const next = new Set(handled);
  const ids: string[] = [];
  for (const item of pending) {
    const key = JSON.stringify([runId, item.node_id]);
    if (next.has(key)) continue;
    next.add(key);
    ids.push(item.node_id);
  }
  return { ids, handled: next };
}
