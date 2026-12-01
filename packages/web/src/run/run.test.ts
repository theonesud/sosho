import { describe, expect, it } from "vitest";
import type { Node, RunDetail, RunEvent, RunStatus, RunSummary } from "../api/schema";
import { nodeDisplayName, workflowDisplayName } from "../display";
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
  expansionsFor,
  initialRunState,
  isCurrentTicket,
  nodeStatuses,
  nodeStep,
  parseRunInput,
  pendingFor,
  reconcileSent,
  runReducer,
  runStatus,
  unexplained,
} from "./run-state";
import { compareWaiting, newWaitingIds, sortWaiting, waitingCount, waitingLabel } from "./use-run";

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

  it("lets a running event beat a snapshot of the same attempt", () => {
    const state = apply(
      { type: "event", event: started(1, "a") },
      { type: "detail", detail: detail("running", { t: "done", a: "done", b: "pending" }) },
    );
    const statuses = nodeStatuses(state);
    expect(statuses.get("t")).toBe("succeeded");
    expect(statuses.get("a")).toBe("running");
    expect(statuses.get("b")).toBe("pending");
  });
});

describe("run node status by attempt", () => {
  it("lets the higher attempt win between the snapshot and the events", () => {
    const later = detail("running", { a: "done" });
    const ahead = {
      ...later,
      progress: later.progress && {
        ...later.progress,
        nodes: { a: { status: "done" as const, attempt: 2 } },
      },
    };
    const stale = apply(
      { type: "event", event: started(5, "a") },
      { type: "detail", detail: ahead },
    );
    expect(nodeStatuses(stale).get("a")).toBe("succeeded");
    const newer = apply(
      { type: "detail", detail: ahead },
      { type: "event", event: { attempt: 3, seq: 1, type: "node_started", node: "a" } },
    );
    expect(nodeStatuses(newer).get("a")).toBe("running");
  });

  it("derives the run status from the detail only", () => {
    const state = apply(
      { type: "event", event: { attempt: 0, seq: 9, type: "run_finished", status: "failed" } },
      { type: "detail", detail: detail("running", { a: "running" }) },
    );
    expect(runStatus(state)).toBe("running");
    expect(runStatus(apply({ type: "event", event: started(1, "a") }))).toBeNull();
  });

  it("keeps events of another attempt and clears them on reopen", () => {
    const again: RunEvent = { attempt: 1, seq: 1, type: "node_started", node: "a" };
    const state = apply(
      { type: "event", event: started(1, "a") },
      { type: "event", event: again },
      { type: "event", event: again },
    );
    expect(state.events.map((event) => [event.attempt, event.seq])).toEqual([
      [0, 1],
      [1, 1],
    ]);
    const cleared = runReducer(
      runReducer(state, { type: "detail", detail: detail("running", {}) }),
      { type: "clearEvents" },
    );
    expect(cleared.events).toEqual([]);
    expect(cleared.detail?.summary.run_id).toBe("r1");
  });
});

describe("run node outcomes", () => {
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
              rejected_replies: [],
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
});

describe("run events the snapshot cannot explain", () => {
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

  it("reads output from a host child node result", () => {
    const state = apply({
      type: "detail",
      detail: detail(
        "succeeded",
        { a: "done" },
        {
          steps: [
            {
              step: 2,
              name: "node_workflow",
              child_run_id: "r1:n:a:1",
              error: null,
              started_at: 5,
              completed_at: 10,
              output: null,
            },
            {
              step: 3,
              name: "DBOS.getResult",
              child_run_id: "r1:n:a:1",
              error: null,
              started_at: 10,
              completed_at: 10,
              output: { output: { text: "hello", role: "local-uncensored" }, llm_calls: 1 },
            },
          ],
        },
      ),
    });
    expect(nodeStep(state.detail, "a")).toMatchObject({
      output: { text: "hello", role: "local-uncensored" },
      startedAt: 5,
      completedAt: 10,
    });
  });
});

describe("run action availability", () => {
  it("offers each action only for the statuses that allow it", () => {
    expect(availableActions("pending")).toEqual({ cancel: true, resume: false });
    expect(availableActions("running")).toEqual({ cancel: true, resume: false });
    expect(availableActions("waiting")).toEqual({ cancel: true, resume: false });
    expect(availableActions("succeeded")).toEqual({ cancel: false, resume: false });
    expect(availableActions("failed")).toEqual({ cancel: false, resume: false });
    expect(availableActions("cancelled")).toEqual({ cancel: false, resume: true });
    expect(availableActions("failed", "MAX_RECOVERY_ATTEMPTS_EXCEEDED").resume).toBe(true);
    expect(availableActions(null)).toEqual({ cancel: false, resume: false });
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

describe("waiting list", () => {
  const runs = [
    run("late", "w1", 20),
    run("none-a", "w2", null),
    run("early", "w1", 10),
    run("none-b", null, null),
    run("mid", "w2", 15),
  ];
  const waiting = sortWaiting(runs);

  it("returns a flat list, oldest first, with unknown ages last in input order", () => {
    expect(waiting.map((r) => r.run_id)).toEqual(["early", "mid", "late", "none-a", "none-b"]);
    expect(waitingCount(waiting)).toBe(5);
  });

  it("never gives a NaN to the sort for two unknown ages", () => {
    expect(compareWaiting(run("a", "w", null), run("b", "w", null))).toBe(0);
  });

  it("words the count", () => {
    expect(waitingLabel(1)).toBe("1 run waits for you");
    expect(waitingLabel(2)).toBe("2 runs wait for you");
  });
});

describe("stale detail guard", () => {
  it("accepts a detail only for the open run and generation", () => {
    const ticket = { runId: "r1", generation: 2 };
    expect(isCurrentTicket(ticket, { runId: "r1", generation: 2 })).toBe(true);
    expect(isCurrentTicket(ticket, { runId: "r2", generation: 2 })).toBe(false);
    expect(isCurrentTicket(ticket, { runId: "r1", generation: 3 })).toBe(false);
    expect(isCurrentTicket(ticket, { runId: null, generation: 2 })).toBe(false);
  });
});

describe("sent human replies", () => {
  const waiting = detail(
    "waiting",
    { h: "running" },
    {
      pending_human: [
        {
          node_id: "h",
          run_id: "r1:h:1",
          prompt: "p",
          show: null,
          actions: ["approve"],
          wait_seconds: 1,
          rejected_replies: [],
        },
      ],
    },
  );

  it("keeps a request marked until a detail without it arrives", () => {
    const sent = new Set(["r1:h:1"]);
    expect([...reconcileSent(sent, waiting)]).toEqual(["r1:h:1"]);
    expect([...reconcileSent(sent, detail("running", { h: "done" }))]).toEqual([]);
    expect([...reconcileSent(sent, null)]).toEqual(["r1:h:1"]);
  });

  it("locks only the request that got a reply when a run has two requests", () => {
    const request = (node_id: string) => ({
      node_id,
      run_id: `r1:${node_id}:1`,
      prompt: "p",
      show: null,
      actions: ["approve" as const],
      wait_seconds: 1,
      rejected_replies: [],
    });
    const two = detail(
      "waiting",
      { h: "running", k: "running" },
      {
        pending_human: [request("h"), request("k")],
      },
    );
    const sent = new Set(["r1:h:1"]);
    const kept = reconcileSent(sent, two);
    expect(kept.has("r1:h:1")).toBe(true);
    expect(kept.has("r1:k:1")).toBe(false);
    const state = { ...initialRunState, detail: two };
    expect(pendingFor(state, "k")?.run_id).toBe("r1:k:1");
  });
});

describe("auto expand once for each run and node", () => {
  const item = (node_id: string, run_id: string) => ({ node_id, run_id });

  it("dedupes by run and node, not by the child run", () => {
    const first = expansionsFor(new Set(), "r1", [item("h", "r1:h:1")]);
    expect(first.ids).toEqual(["h"]);
    const again = expansionsFor(first.handled, "r1", [item("h", "r1:h:2"), item("k", "r1:k:1")]);
    expect(again.ids).toEqual(["k"]);
    const other = expansionsFor(again.handled, "r2", [item("h", "r2:h:1")]);
    expect(other.ids).toEqual(["h"]);
  });
});

describe("display names", () => {
  it("falls back to the kind and never to an identifier", () => {
    const llm: Node = { kind: "llm", id: "n_1", role: "r", prompt: "p" };
    const wait: Node = { kind: "wait", id: "n_2", seconds: 1 };
    const trigger: Node = { kind: "trigger", id: "n_3" };
    expect(nodeDisplayName(llm)).toBe("Untitled LLM node");
    expect(nodeDisplayName({ ...wait, name: "  " })).toBe("Untitled Wait node");
    expect(nodeDisplayName({ ...wait, name: "Pause" })).toBe("Pause");
    expect(nodeDisplayName(trigger)).toBe("Manual");
    expect(workflowDisplayName("Daily")).toBe("Daily");
    expect(workflowDisplayName(undefined)).toBe("Deleted workflow");
    expect(workflowDisplayName(null)).toBe("Deleted workflow");
  });
});
