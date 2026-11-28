import { describe, expect, it } from "vitest";
import type { RunDetail, RunEvent, RunStatus, RunSummary } from "../api/schema";
import type { KeyValueStore } from "../state/storage";
import {
  DEFAULT_INPUT,
  loadRunInput,
  rememberSentInput,
  saveRunInput,
  sentInput,
} from "../state/storage";
import {
  availableActions,
  initialRunState,
  nodeStatuses,
  nodeStep,
  parseRunInput,
  runReducer,
  runStatus,
  unexplained,
} from "./run-state";
import { groupWaiting, newWaitingIds, waitingCount, waitingLabel } from "./use-run";

type Snapshot = "pending" | "running" | "done" | "skipped";

function detail(
  status: RunStatus,
  nodes: Record<string, Snapshot>,
  extra: Partial<RunDetail> = {},
) {
  const base: RunDetail = {
    summary: {
      run_id: "r1",
      status,
      dbos_status: "PENDING",
      workflow_id: "w",
      version: 1,
      created_at: 1,
      updated_at: 2,
      app_version: null,
      forked_from: null,
      parent_run_id: null,
    },
    output: null,
    error: null,
    progress: {
      status,
      nodes: Object.fromEntries(
        Object.entries(nodes).map(([id, node]) => [id, { status: node, attempt: 0 }]),
      ),
      steps: 0,
      llm_calls: 0,
      waiting: {},
    },
    pending_human: [],
    steps: [],
  };
  return { ...base, ...extra };
}

const started = (seq: number, node: string): RunEvent => ({
  attempt: 0,
  seq,
  type: "node_started",
  node,
});
const finished = (seq: number, node: string): RunEvent => ({
  attempt: 0,
  seq,
  type: "node_finished",
  node,
  output: {},
});
const failed = (seq: number, node: string): RunEvent => ({
  attempt: 0,
  seq,
  type: "node_failed",
  node,
  error: "boom",
});

function apply(...actions: Parameters<typeof runReducer>[1][]) {
  return actions.reduce(runReducer, initialRunState);
}

describe("run status from snapshot plus events", () => {
  it("ignores duplicate events and sorts out-of-order events", () => {
    const state = apply(
      { type: "event", event: finished(3, "a") },
      { type: "event", event: started(2, "a") },
      { type: "event", event: started(2, "a") },
      { type: "event", event: started(4, "b") },
    );
    expect(state.events.map((event) => event.seq)).toEqual([2, 3, 4]);
    expect(nodeStatuses(state).get("a")).toBe("succeeded");
    expect(nodeStatuses(state).get("b")).toBe("running");
  });

  it("lets a settled snapshot beat a lagging running event", () => {
    const state = apply(
      { type: "event", event: started(1, "a") },
      { type: "detail", detail: detail("running", { t: "done", a: "done", b: "pending" }) },
    );
    const statuses = nodeStatuses(state);
    expect(statuses.get("t")).toBe("succeeded");
    expect(statuses.get("a")).toBe("succeeded");
    expect(statuses.get("b")).toBe("pending");
  });

  it("marks failed, skipped, waiting, and cancelled nodes", () => {
    const waiting = apply({
      type: "detail",
      detail: detail(
        "waiting",
        { h: "running", s: "skipped", n: "pending" },
        {
          pending_human: [
            {
              node_id: "h",
              run_id: "r1:h:1",
              prompt: "p",
              show: null,
              actions: ["approve"],
              wait_seconds: 1,
            },
          ],
        },
      ),
    });
    expect(runStatus(waiting)).toBe("waiting");
    expect(nodeStatuses(waiting).get("h")).toBe("waiting");
    expect(nodeStatuses(waiting).get("s")).toBe("skipped");

    const dead = apply(
      { type: "event", event: started(1, "x") },
      { type: "event", event: failed(2, "x") },
      { type: "event", event: started(3, "y") },
      { type: "detail", detail: detail("failed", { x: "pending", y: "running" }) },
    );
    expect(nodeStatuses(dead).get("x")).toBe("failed");
    expect(nodeStatuses(dead).get("y")).toBe("cancelled");
    expect(runStatus(dead)).toBe("failed");
  });

  it("flags events the snapshot cannot explain and reads the full step output", () => {
    const empty = apply();
    expect(unexplained(empty, started(1, "a"))).toBe(true);
    const state = apply({
      type: "detail",
      detail: detail(
        "running",
        { a: "running" },
        {
          steps: [
            {
              step: 6,
              name: "tool:a",
              child_run_id: null,
              error: null,
              started_at: 5,
              completed_at: 9,
              output: { output: { v: 1 }, llm_calls: 0 },
            },
          ],
        },
      ),
    });
    expect(unexplained(state, started(1, "a"))).toBe(false);
    expect(unexplained(state, started(2, "zzz"))).toBe(true);
    expect(nodeStep(state.detail, "a")).toMatchObject({
      output: { v: 1 },
      startedAt: 5,
      completedAt: 9,
    });
  });
});

describe("run action availability", () => {
  it("offers each action only for the statuses that allow it", () => {
    expect(availableActions("pending")).toEqual({ cancel: true, resume: false, fork: false });
    expect(availableActions("running")).toEqual({ cancel: true, resume: false, fork: false });
    expect(availableActions("waiting")).toEqual({ cancel: true, resume: false, fork: false });
    expect(availableActions("succeeded")).toEqual({ cancel: false, resume: false, fork: true });
    expect(availableActions("failed")).toEqual({ cancel: false, resume: false, fork: true });
    expect(availableActions("cancelled")).toEqual({ cancel: false, resume: true, fork: true });
    expect(availableActions("failed", "MAX_RECOVERY_ATTEMPTS_EXCEEDED").resume).toBe(true);
    expect(availableActions(null)).toEqual({ cancel: false, resume: false, fork: false });
  });
});

function memory(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
    key: (at) => [...data.keys()][at] ?? null,
    get length() {
      return data.size;
    },
  };
}

describe("run input persistence", () => {
  it("keeps the text for each workflow and survives a broken store", () => {
    const store = memory();
    expect(loadRunInput("a", store)).toBe(DEFAULT_INPUT);
    saveRunInput("a", '{"x":1}', store);
    saveRunInput("b", '{"y":2}', store);
    expect(loadRunInput("a", store)).toBe('{"x":1}');
    expect(loadRunInput("b", store)).toBe('{"y":2}');
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {},
      key: () => null,
      length: 0,
    };
    saveRunInput("a", "{}", broken);
    expect(loadRunInput("a", broken)).toBe(DEFAULT_INPUT);
  });

  it("validates the JSON object and remembers what a run received", () => {
    expect(parseRunInput("")).toEqual({ ok: true, value: {} });
    expect(parseRunInput('{"a":[1]}')).toEqual({ ok: true, value: { a: [1] } });
    expect(parseRunInput("[1]").ok).toBe(false);
    expect(parseRunInput("{bad").ok).toBe(false);
    const store = memory();
    rememberSentInput("r1", { q: "hi" }, store);
    expect(sentInput("r1", store)).toEqual({ q: "hi" });
    expect(sentInput("r2", store)).toBeNull();
  });
});

const run = (
  run_id: string,
  workflow_id: string | null,
  created_at: number | null,
): RunSummary => ({
  run_id,
  status: "waiting",
  dbos_status: "PENDING",
  workflow_id,
  version: 1,
  created_at,
  updated_at: created_at,
  app_version: null,
  forked_from: null,
  parent_run_id: null,
});

describe("newWaitingIds", () => {
  it("reports nothing on the first load", () => {
    expect(newWaitingIds(null, [run("a", "w", 1)])).toEqual([]);
  });

  it("reports only ids that the last poll did not have", () => {
    const runs = [run("a", "w", 1), run("b", "w", 2)];
    expect(newWaitingIds(new Set(["a"]), runs)).toEqual(["b"]);
    expect(newWaitingIds(new Set(["a", "b"]), runs)).toEqual([]);
    expect(newWaitingIds(new Set(["a", "b", "c"]), [])).toEqual([]);
  });
});

describe("grouping", () => {
  const runs = [
    run("late", "w1", 20),
    run("x", "w2", 5),
    run("early", "w1", 10),
    run("n", null, 1),
  ];
  const waiting = groupWaiting(runs);

  it("groups by workflow, oldest first, and skips runs without a workflow", () => {
    expect(waiting.get("w1")?.map((r) => r.run_id)).toEqual(["early", "late"]);
    expect(waiting.has("null")).toBe(false);
    expect(waitingCount(waiting)).toBe(3);
  });

  it("words the count", () => {
    expect(waitingLabel(1)).toBe("1 run waits for you");
    expect(waitingLabel(2)).toBe("2 runs wait for you");
  });
});
