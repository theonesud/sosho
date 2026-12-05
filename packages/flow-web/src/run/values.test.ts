import { describe, expect, it } from "vitest";
import { layoutGraph, type NodeShape } from "../layout/layout";
import { agentNode, endNode, flow, port, startNode } from "../test-support";
import type { Attempt, RunData } from "./run-state";
import { shapeOf } from "./shape";
import { formatCost, formatDuration, previewShape, valueAt, wireLabel, wireValue } from "./values";

function done(outputs: Attempt["outputs"], status: Attempt["status"] = "done"): Attempt {
  return {
    attempt: 1,
    status,
    outputs,
    error: null,
    startedAt: null,
    finishedAt: null,
    steps: [],
    text: "",
    subRunId: null,
  };
}

const WIRE = { from_node: "s", from_port: "doc.title", to_node: "e", to_port: "out" };

const EMPTY: NodeShape = { lead: 0, outputExtra: new Map() };

describe("run values", () => {
  it("maps a wire to the value of the source field and only when the source is done", () => {
    const run: RunData = {
      status: "running",
      error: null,
      nodes: { s: [done({ doc: { title: "Hi", n: 2 } })] },
    };
    expect(wireValue(WIRE, run)).toBe("Hi");
    expect(wireValue({ ...WIRE, from_port: "doc.missing" }, run)).toBeUndefined();
    expect(valueAt({ doc: { title: "Hi" } }, "doc.title.deeper")).toBeUndefined();
    const pending: RunData = { ...run, nodes: { s: [done({}, "running")] } };
    expect(wireValue(WIRE, pending)).toBeUndefined();
    expect(wireValue(WIRE, undefined)).toBeUndefined();
  });

  it("shortens labels, previews three lines, expands in place, and formats time and cost", () => {
    expect(wireLabel("a short one")).toBe("a short one");
    expect(wireLabel({ a: "x".repeat(40) })).toHaveLength(14);
    const long = Array.from({ length: 9 }, (_, at) => `line ${at}`).join("\n");
    const closed = previewShape(long, false);
    const open = previewShape(long, true);
    expect([closed.lines, closed.overflow, open.lines]).toEqual([3, true, 9]);
    expect(open.height).toBeGreaterThan(closed.height);
    expect(previewShape("one", false).overflow).toBe(false);
    expect(formatDuration("2026-12-04T10:00:00Z", "2026-12-04T10:00:01.500Z", 0)).toBe("1.5s");
    expect(formatDuration("2026-12-04T10:00:00Z", null, Date.parse("2026-12-04T10:01:05Z"))).toBe(
      "1m 5s",
    );
    expect([formatCost(0), formatCost(null), formatCost(0.0123), formatCost(0.0004)]).toEqual([
      null,
      null,
      "$0.01",
      "$0.0004",
    ]);
  });

  it("grows a node for its previews and keeps the output dot below the lead block", () => {
    const start = { ...startNode("s", [port("t")]), outputs: [port("t")] };
    const agent = { ...agentNode("a", "x"), outputs: [port("answer")] };
    const end = endNode("e", []);
    const workflow = flow([start, agent, end]);
    const text = "w ".repeat(120);
    const plain = layoutGraph(workflow, new Map(), {
      shape: () => shapeOf(agent, undefined, new Set()),
    });
    const shown = shapeOf(agent, done({ answer: text }), new Set());
    const grown = layoutGraph(workflow, new Map(), {
      shape: (path) => (path === "a" ? shown : EMPTY),
    });
    const expanded = shapeOf(agent, done({ answer: text }), new Set(["a:answer"]));
    expect(grown.nodes.get("a")?.rect.height).toBeGreaterThan(
      plain.nodes.get("a")?.rect.height ?? 0,
    );
    expect(expanded.outputExtra.get("answer")).toBeGreaterThan(
      shown.outputExtra.get("answer") ?? 0,
    );
    const failed = shapeOf(agent, { ...done({}, "failed"), error: "boom" }, new Set());
    expect(failed.lead).toBeGreaterThan(0);
  });
});
