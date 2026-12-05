import { describe, expect, it } from "vitest";
import { eventSchema, type RunEvent } from "../api/run-schema";
import { layoutGraph } from "../layout/layout";
import { flow, subWorkflow, workflowNode } from "../test-support";
import { initialStream, reduceStream, scopeRun } from "./run-state";
import { attemptAt, labelScopes, scopeAt, selectedPath, statusAt } from "./scope-view";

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

describe("nested run state in frames", () => {
  it("routes each frame path to the run of its sub-run, two levels deep", () => {
    counter = 0;
    const state = feed([
      event({ kind: "run_status", status: "running" }),
      event({ node_id: "f", attempt: 1, status: "running", sub_run_id: "s1" }),
      event({ run_id: "s1", node_id: "deep", attempt: 1, status: "running", sub_run_id: "s2" }),
      event({ run_id: "s2", node_id: "x", attempt: 1, status: "done", outputs: { v: "two" } }),
      event({ run_id: "s1", node_id: "start", attempt: 1, status: "done", outputs: { v: "one" } }),
    ]);
    expect(scopeRun(state, []).runId).toBe("r1");
    expect(scopeRun(state, ["f"]).runId).toBe("s1");
    expect(scopeRun(state, ["f", "deep"]).runId).toBe("s2");
    expect(attemptAt(state, "f/deep/x")?.outputs).toEqual({ v: "two" });
    expect(attemptAt(state, "f/start")?.outputs).toEqual({ v: "one" });
    expect(statusAt(state, "f")).toBe("running");
    expect(statusAt(state, "f/deep/end")).toBe("waiting");
  });

  it("shows the new sub-run after a rerun and marks frames that never started as not run", () => {
    counter = 0;
    const state = feed([
      event({ kind: "run_status", status: "running" }),
      event({ node_id: "f", attempt: 1, status: "done", sub_run_id: "s1" }),
      event({ run_id: "s1", node_id: "start", attempt: 1, status: "done", outputs: { v: "old" } }),
      event({ node_id: "f", attempt: 2, status: "running", sub_run_id: "s9" }),
      event({ run_id: "s9", node_id: "start", attempt: 1, status: "done", outputs: { v: "new" } }),
      event({ node_id: "g", attempt: 1, status: "not_run" }),
    ]);
    expect(scopeAt(state, "f/start").runId).toBe("s9");
    expect(attemptAt(state, "f/start")?.outputs).toEqual({ v: "new" });
    expect(state.runs.s1?.nodes.start?.[0]?.outputs).toEqual({ v: "old" });
    expect(statusAt(state, "g/start")).toBe("not_run");
    expect(scopeAt(state, "g/start").runId).toBeNull();
  });

  it("builds one label scope for each frame with its own run and the path prefix", () => {
    counter = 0;
    const state = feed([
      event({ node_id: "f", attempt: 1, status: "running", sub_run_id: "s1" }),
      event({
        run_id: "s1",
        node_id: "start",
        attempt: 1,
        status: "done",
        outputs: { topic: "a" },
      }),
    ]);
    const sub = subWorkflow("sub", ["topic"], ["topic"]);
    const outer = flow([workflowNode("f", "sub", 1, { inputs: [], outputs: [] })]);
    const layout = layoutGraph(outer, new Map(), {
      frames: { resolve: () => sub, collapsed: new Set() },
    });
    const scopes = labelScopes(layout, state);
    expect(scopes.map((scope) => scope.prefix)).toEqual(["", "f/"]);
    expect(scopes[1]?.run?.nodes.start?.[0]?.outputs).toEqual({ topic: "a" });
    expect(scopes[1]?.wires).toHaveLength(1);
  });

  it("joins the sub-run chain with the waiting node into the selected path", () => {
    expect(selectedPath(["f", "deep"], "ask")).toBe("f/deep/ask");
    expect(selectedPath([], "ask")).toBe("ask");
    expect(selectedPath(["f"], null)).toBeNull();
  });
});
