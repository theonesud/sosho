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

type Raw = Record<string, unknown>;

function eventsOf(raws: readonly Raw[]): RunEvent[] {
  return raws.map((raw, at) =>
    eventSchema.parse({ seq: at + 1, run_id: "r1", kind: "node_status", ...raw }),
  );
}

function feed(events: readonly RunEvent[], from = initialStream("r1")) {
  return events.reduce((state, item) => reduceStream(state, { type: "event", event: item }), from);
}

describe("J7 run events and streams", () => {
  it("tracks statuses, agent progress, outputs, errors, and rerun attempts", () => {
    const events = eventsOf([
      { kind: "run_status", status: "running" },
      { node_id: "a", attempt: 1, status: "running", started_at: "2026-12-04T10:00:00Z" },
      {
        node_id: "a",
        attempt: 1,
        kind: "agent_step",
        status: "running",
        outputs: { line: "tool: read a.txt" },
      },
      { node_id: "a", attempt: 1, kind: "agent_text", status: "running", outputs: { text: "Hel" } },
      {
        node_id: "a",
        attempt: 1,
        kind: "agent_text",
        status: "running",
        outputs: { text: "Hello" },
      },
      { node_id: "h", attempt: 1, status: "waiting" },
      {
        node_id: "a",
        attempt: 1,
        status: "done",
        outputs: { answer: "Hello" },
        finished_at: "2026-12-04T10:00:02Z",
      },
      { node_id: "b", attempt: 1, status: "failed", error: "bad input" },
      { node_id: "a", attempt: 2, status: "running", started_at: "2026-12-04T10:01:00Z" },
    ]);
    const state = feed(events);
    const run = state.runs.r1;
    expect(run?.nodes.a?.[0]).toMatchObject({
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
    expect(state.lastSeq).toBe(events.length);
  });

  it("routes nested run ids, links sub-runs, and ignores replayed sequence numbers", () => {
    const events = eventsOf([
      { node_id: "w", attempt: 1, status: "running", sub_run_id: "sub-1" },
      { run_id: "sub-1", node_id: "inner", attempt: 1, status: "done", outputs: { x: 1 } },
      { run_id: "sub-1", kind: "run_status", status: "done" },
      { kind: "run_status", status: "failed", error: "boom" },
    ]);
    const once = feed(events);
    expect(feed(events, once)).toBe(once);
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

  it("allows cancel while active and resume after a cancel or a recovery failure", () => {
    expect(availableActions("running")).toEqual({ cancel: true, resume: false });
    expect(availableActions("waiting")).toEqual({ cancel: true, resume: false });
    expect(availableActions("succeeded")).toEqual({ cancel: false, resume: false });
    expect(availableActions("failed")).toEqual({ cancel: false, resume: false });
    expect(availableActions("cancelled")).toEqual({ cancel: false, resume: true });
    expect(availableActions("running", "MAX_RECOVERY_ATTEMPTS_EXCEEDED").resume).toBe(true);
    expect(availableActions(null)).toEqual({ cancel: false, resume: false });
    const state = feed(
      eventsOf([
        { kind: "run_status", status: "running" },
        { kind: "run_status", status: "cancelled", error: "Run cancelled by person" },
      ]),
    );
    expect(state.runs.r1?.status).toBe("cancelled");
  });
});
