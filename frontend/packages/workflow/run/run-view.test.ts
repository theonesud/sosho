import { describe, expect, it } from "vitest";
import { helpRows } from "../editor/help-rows";
import { initialValues, problemsByField, submitValues } from "../forms/forms";
import { formatRoute, parseRoute } from "../model/route";
import { eventSchema, type RunEvent } from "../model/schema/run";
import {
  agentNode,
  endNode,
  makeWorkflow,
  port,
  startNode,
  subWorkflow,
  TEXT_TYPE,
  workflowNode,
} from "../model/test-support";
import {
  type Attempt,
  initialStream,
  type RunData,
  reduceStream,
  scopeRun,
} from "../parts/run-state";
import {
  formatCost,
  formatDuration,
  previewShape,
  valueAt,
  wireLabel,
  wireValue,
} from "../parts/values";
import { layoutGraph, type NodeShape, type Rect, wireEnds } from "../scene/layout";
import {
  CHIP_HEIGHT,
  chipWidth,
  type LabelSpot,
  labelObstacles,
  placeLabels,
} from "./label-layout";
import { attemptAt, labelScopes, scopeAt, selectedPath, statusAt } from "./scope-view";
import { shapeOf } from "./shape";

type Raw = Record<string, unknown>;

function feed(raws: readonly Raw[]) {
  const events: RunEvent[] = raws.map((raw, at) =>
    eventSchema.parse({ seq: at + 1, run_id: "r1", kind: "node_status", ...raw }),
  );
  return events.reduce(
    (state, item) => reduceStream(state, { type: "event", event: item }),
    initialStream("r1"),
  );
}

function spot(
  id: string,
  text: string,
  from: LabelSpot["from"],
  to: LabelSpot["to"],
  blocked: Rect[] = [],
): LabelSpot {
  return { id, text, from, to, blocked };
}

function overlaps(at: { x: number; y: number }, text: string, rect: Rect): boolean {
  const width = chipWidth(text);
  return (
    at.x + width / 2 > rect.x &&
    at.x - width / 2 < rect.x + rect.width &&
    at.y + CHIP_HEIGHT / 2 > rect.y &&
    at.y - CHIP_HEIGHT / 2 < rect.y + rect.height
  );
}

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

describe("J8 run view", () => {
  it("routes each frame path to its sub-run, two levels deep, and keeps the selected node in the address", () => {
    const state = feed([
      { kind: "run_status", status: "running" },
      { node_id: "f", attempt: 1, status: "running", sub_run_id: "s1" },
      { run_id: "s1", node_id: "deep", attempt: 1, status: "running", sub_run_id: "s2" },
      { run_id: "s2", node_id: "x", attempt: 1, status: "done", outputs: { v: "two" } },
      { run_id: "s1", node_id: "start", attempt: 1, status: "done", outputs: { v: "one" } },
    ]);
    expect(scopeRun(state, []).runId).toBe("r1");
    expect(scopeRun(state, ["f"]).runId).toBe("s1");
    expect(scopeRun(state, ["f", "deep"]).runId).toBe("s2");
    expect(attemptAt(state, "f/deep/x")?.outputs).toEqual({ v: "two" });
    expect(attemptAt(state, "f/start")?.outputs).toEqual({ v: "one" });
    expect(statusAt(state, "f")).toBe("running");
    expect(statusAt(state, "f/deep/end")).toBe("waiting");
    expect(selectedPath(["f", "deep"], "ask")).toBe("f/deep/ask");
    expect(selectedPath([], "ask")).toBe("ask");
    expect(selectedPath(["f"], null)).toBeNull();

    const route = { kind: "workflow", id: "a", version: null, runId: "r1", node: "n 1/x" } as const;
    expect(formatRoute(route)).toBe("/workflow/w/a?run=r1&node=n%201%2Fx");
    expect(parseRoute("/workflow/w/a", "?run=r1&node=n%201%2Fx")).toEqual(route);
    expect(formatRoute({ ...route, runId: null })).toBe("/workflow/w/a");
  });

  it("shows the new sub-run after a rerun and marks frames that never started as not run", () => {
    const state = feed([
      { kind: "run_status", status: "running" },
      { node_id: "f", attempt: 1, status: "done", sub_run_id: "s1" },
      { run_id: "s1", node_id: "start", attempt: 1, status: "done", outputs: { v: "old" } },
      { node_id: "f", attempt: 2, status: "running", sub_run_id: "s9" },
      { run_id: "s9", node_id: "start", attempt: 1, status: "done", outputs: { v: "new" } },
      { node_id: "g", attempt: 1, status: "not_run" },
    ]);
    expect(scopeAt(state, "f/start").runId).toBe("s9");
    expect(attemptAt(state, "f/start")?.outputs).toEqual({ v: "new" });
    expect(state.runs.s1?.nodes.start?.[0]?.outputs).toEqual({ v: "old" });
    expect(statusAt(state, "g/start")).toBe("not_run");
    expect(scopeAt(state, "g/start").runId).toBeNull();
  });

  it("builds one label scope for each frame with its own run and the path prefix", () => {
    const state = feed([
      { node_id: "f", attempt: 1, status: "running", sub_run_id: "s1" },
      { run_id: "s1", node_id: "start", attempt: 1, status: "done", outputs: { topic: "a" } },
    ]);
    const sub = subWorkflow("sub", ["topic"], ["topic"]);
    const outer = makeWorkflow([workflowNode("f", "sub", 1, { inputs: [], outputs: [] })]);
    const layout = layoutGraph(outer, new Map(), {
      frames: { resolve: () => sub, collapsed: new Set() },
    });
    const scopes = labelScopes(layout, state);
    expect(scopes.map((scope) => scope.prefix)).toEqual(["", "f/"]);
    expect(scopes[1]?.run?.nodes.start?.[0]?.outputs).toEqual({ topic: "a" });
    expect(scopes[1]?.wires).toHaveLength(1);
  });

  it("keeps wire labels apart, stable for any order, and off every node and frame", () => {
    const line = (id: string, x: number, y: number, text: string) =>
      spot(id, text, { x: x - 60, y }, { x: x + 60, y });
    const placed = placeLabels([
      line("far", 400, 100, "far"),
      line("a", 100, 100, "otters"),
      line("b", 110, 104, "otters"),
      line("c", 105, 108, "tea"),
    ]);
    const boxes = ["a", "b", "c"].map((id) => ({ id, at: placed.get(id) }));
    for (const first of boxes) {
      for (const second of boxes) {
        if (first.id >= second.id || !first.at || !second.at) continue;
        const apart =
          Math.abs(first.at.x - second.at.x) > 50 ||
          Math.abs(first.at.y - second.at.y) >= CHIP_HEIGHT;
        expect(apart).toBe(true);
      }
    }
    expect(placed.get("far")).toEqual({ x: 400, y: 100 });
    const pair = [
      spot("a", "one", { x: 0, y: 0 }, { x: 100, y: 0 }),
      spot("b", "two", { x: 0, y: 0 }, { x: 100, y: 0 }),
    ];
    expect(placeLabels(pair)).toEqual(placeLabels([...pair].reverse()));
    const node: Rect = { x: 150, y: 60, width: 100, height: 80 };
    const moved = placeLabels([
      spot("w", "value", { x: 0, y: 100 }, { x: 400, y: 100 }, [node]),
    ]).get("w");
    expect(moved).toBeDefined();
    if (moved) expect(overlaps(moved, "value", node)).toBe(false);
  });

  it("never covers a node or a frame in a laid out graph", () => {
    const inner = makeWorkflow(
      [startNode("s", [port("x")]), endNode("e", [{ name: "x", type: TEXT_TYPE }])],
      [{ from_node: "s", from_port: "x", to_node: "e", to_port: "x" }],
    );
    const sub = workflowNode("f", "inner", 1, { inputs: [port("x")], outputs: [port("x")] });
    const top = makeWorkflow(
      [startNode("t", [port("x")]), sub, endNode("o", [{ name: "x", type: TEXT_TYPE }])],
      [
        { from_node: "t", from_port: "x", to_node: "f", to_port: "x" },
        { from_node: "f", from_port: "x", to_node: "o", to_port: "x" },
        { from_node: "t", from_port: "x", to_node: "o", to_port: "x" },
      ],
    );
    const layout = layoutGraph(top, new Map(), {
      frames: { resolve: () => inner, collapsed: new Set() },
    });
    const text = "a long value text that is cut";
    const wires = [
      ["", top.wires],
      ["f/", inner.wires],
    ] as const;
    const spots = wires.flatMap(([prefix, list]) =>
      list.flatMap((wire) => {
        const ends = wireEnds(layout, wire, prefix);
        if (!ends) return [];
        return [
          spot(`${prefix}${wire.from_node}.${wire.to_node}`, text, ends.from, ends.to, [
            ...labelObstacles(layout, prefix),
          ]),
        ];
      }),
    );
    const placed = placeLabels(spots);
    for (const item of spots) {
      const at = placed.get(item.id);
      expect(at).toBeDefined();
      if (!at) continue;
      for (const rect of item.blocked) expect(overlaps(at, text, rect)).toBe(false);
    }
  });

  it("maps a wire to the value of its source field, only when the source is done", () => {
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
    const workflow = makeWorkflow([start, agent, endNode("e", [])]);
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

  it("fills typed run form defaults, drops unset fields on submit, and groups reply problems by field", () => {
    const values = initialValues([
      { name: "topic", type: { kind: "text" }, initial: null },
      { name: "count", type: { kind: "number" }, initial: 3 },
      { name: "ok", type: { kind: "yes_no" }, initial: null },
      { name: "tone", type: { kind: "choice", options: ["warm", "dry"] }, initial: null },
      { name: "tags", type: { kind: "list", item: { kind: "text" } }, initial: ["a"] },
      {
        name: "doc",
        type: { kind: "object", fields: [{ name: "id", type: { kind: "number" } }] },
        initial: null,
      },
    ]);
    expect(values).toEqual({
      topic: undefined,
      count: 3,
      ok: false,
      tone: "warm",
      tags: ["a"],
      doc: { id: 0 },
    });
    expect(submitValues(values)).toEqual({
      count: 3,
      ok: false,
      tone: "warm",
      tags: ["a"],
      doc: { id: 0 },
    });
    const found = problemsByField([
      "value.age: expected a number",
      "value.tags[1]: expected text",
      "value.age: too large",
      "something else",
    ]);
    expect(found.get("age")).toHaveLength(2);
    expect(found.get("tags")).toEqual(["value.tags[1]: expected text"]);
    expect(found.get("something")).toEqual(["something else"]);
  });

  it("lists only the actions that apply in run mode", () => {
    const run = helpRows(true).map((row) => row.action);
    expect(run).toEqual(["Zoom in", "Zoom out", "Reset zoom", "Fit all"]);
    expect(run).toContain("Fit all");
    const edit = helpRows(false);
    expect(edit.find((entry) => entry.action === "Zoom in")?.group).toBe("View");
    const inputs = edit.flatMap((entry) => entry.keys);
    expect(inputs.some((keys) => /scroll|drag|click|pinch/i.test(keys))).toBe(false);
    expect(edit.find((entry) => entry.action === "Copy")?.group).toBe("Edit");
    expect(new Set(edit.map((entry) => entry.action)).size).toBe(edit.length);
    expect(helpRows(false).length).toBeGreaterThan(run.length);
  });
});
