import { describe, expect, it } from "vitest";
import { eventSchema, type RunEvent } from "../api/run-schema";
import { parseFrames } from "./events";
import {
  availableActions,
  initialStream,
  latestAttempt,
  reduceStream,
  statusOf,
} from "./run-state";

let counter = 0;

function event(raw: Record<string, unknown>): RunEvent {
  counter += 1;
  return eventSchema.parse({ seq: counter, run_id: "r1", kind: "node_status", ...raw });
}

function feed(events: readonly RunEvent[]) {
  return events.reduce(
    (state, item) => reduceStream(state, { type: "event", event: item }),
    initialStream("r1"),
  );
}

describe("run event reducer", () => {
  it("tracks statuses, agent progress, outputs, errors, and rerun attempts", () => {
    counter = 0;
    const state = feed([
      event({ kind: "run_status", status: "running" }),
      event({ node_id: "a", attempt: 1, status: "running", started_at: "2026-12-04T10:00:00Z" }),
      event({
        node_id: "a",
        attempt: 1,
        kind: "agent_step",
        status: "running",
        outputs: { line: "tool: read a.txt" },
      }),
      event({
        node_id: "a",
        attempt: 1,
        kind: "agent_text",
        status: "running",
        outputs: { text: "Hel" },
      }),
      event({
        node_id: "a",
        attempt: 1,
        kind: "agent_text",
        status: "running",
        outputs: { text: "Hello" },
      }),
      event({ node_id: "h", attempt: 1, status: "waiting" }),
      event({
        node_id: "a",
        attempt: 1,
        status: "done",
        outputs: { answer: "Hello" },
        finished_at: "2026-12-04T10:00:02Z",
      }),
      event({ node_id: "b", attempt: 1, status: "failed", error: "bad input" }),
      event({ node_id: "a", attempt: 2, status: "running", started_at: "2026-12-04T10:01:00Z" }),
    ]);
    const run = state.runs.r1;
    const first = run?.nodes.a?.[0];
    expect(first).toMatchObject({
      status: "done",
      outputs: { answer: "Hello" },
      steps: ["tool: read a.txt"],
      text: "Hello",
      finishedAt: "2026-12-04T10:00:02Z",
    });
    expect(run?.nodes.a?.map((item) => [item.attempt, item.status])).toEqual([
      [1, "done"],
      [2, "running"],
    ]);
    expect(latestAttempt(run, "a")?.attempt).toBe(2);
    expect(statusOf(run, "h")).toBe("waiting");
    expect(latestAttempt(run, "b")?.error).toBe("bad input");
    expect(statusOf(run, "never")).toBe("waiting");
    expect(state.lastSeq).toBe(counter);
  });

  it("routes nested run ids, links sub-runs, and ignores replayed sequence numbers", () => {
    counter = 0;
    const events = [
      event({ node_id: "w", attempt: 1, status: "running", sub_run_id: "sub-1" }),
      event({ run_id: "sub-1", node_id: "inner", attempt: 1, status: "done", outputs: { x: 1 } }),
      event({ run_id: "sub-1", kind: "run_status", status: "done" }),
      event({ kind: "run_status", status: "failed", error: "boom" }),
    ];
    const once = feed(events);
    const replay = events.reduce(
      (state, item) => reduceStream(state, { type: "event", event: item }),
      once,
    );
    expect(replay).toBe(once);
    expect(once.subRuns["sub-1"]).toEqual({ runId: "r1", nodeId: "w" });
    expect(latestAttempt(once.runs["sub-1"], "inner")?.outputs).toEqual({ x: 1 });
    expect(once.runs["sub-1"]?.status).toBe("done");
    expect(once.runs.r1?.nodes.inner).toBeUndefined();
    expect(statusOf(once.runs.r1, "unstarted")).toBe("not_run");
    expect(once.runs.r1?.error).toBe("boom");
  });

  it("parses server sent frames across chunk borders and the end frame", () => {
    const first = parseFrames('id: 1\ndata: {"a":1}\n\nid: 2\nda');
    expect(first.frames).toEqual([{ event: "message", data: '{"a":1}' }]);
    const second = parseFrames(`${first.rest}ta: {"b":2}\n\nevent: end\ndata: {}\n\n`);
    expect(second.frames.map((frame) => frame.event)).toEqual(["message", "end"]);
    expect(second.rest).toBe("");
  });
});

describe("available run actions", () => {
  it("allows cancel while active and resume after a cancel or a recovery failure", () => {
    expect(availableActions("running")).toEqual({ cancel: true, resume: false });
    expect(availableActions("waiting")).toEqual({ cancel: true, resume: false });
    expect(availableActions("succeeded")).toEqual({ cancel: false, resume: false });
    expect(availableActions("failed")).toEqual({ cancel: false, resume: false });
    expect(availableActions("cancelled")).toEqual({ cancel: false, resume: true });
    expect(availableActions("running", "MAX_RECOVERY_ATTEMPTS_EXCEEDED").resume).toBe(true);
    expect(availableActions(null)).toEqual({ cancel: false, resume: false });
  });

  it("settles a cancelled run event as the run status", () => {
    counter = 0;
    const state = feed([
      event({ kind: "run_status", status: "running" }),
      event({ kind: "run_status", status: "cancelled", error: "Run cancelled by person" }),
    ]);
    expect(state.runs.r1?.status).toBe("cancelled");
  });
});
