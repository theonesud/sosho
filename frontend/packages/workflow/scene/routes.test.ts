import { describe, expect, it } from "vitest";
import { wirePoint } from "../../../shell/canvas/scene";
import type { PortedWorkflow } from "../model/ports";
import { subWorkflow } from "../model/test-support";
import { layoutGraph, wireEnds } from "./layout";
import { applyOverrides } from "./positions";

function skipping(): PortedWorkflow {
  const base = subWorkflow("skip", ["topic"], ["topic"]);
  const start = base.nodes.find((node) => node.id === "start");
  const end = base.nodes.find((node) => node.id === "end");
  if (!start || !end) throw new Error("test workflow has no start or end");
  const middle = { ...end, id: "mid" };
  const wires = [
    {
      from_node: "start",
      from_port: "topic",
      to_node: "mid",
      to_port: "topic",
    },
    { from_node: "mid", from_port: "topic", to_node: "end", to_port: "topic" },
    {
      from_node: "start",
      from_port: "topic",
      to_node: "end",
      to_port: "topic",
    },
  ];
  return { ...base, nodes: [start, middle, end], wires };
}

describe("wire routes", () => {
  it("routes a wire that skips a rank, and keeps the route when a node moves", () => {
    const workflow = skipping();
    const layout = layoutGraph(workflow, new Map());
    const [near, , skip] = workflow.wires;
    if (!near || !skip) throw new Error("missing wires");
    const routed = wireEnds(layout, skip);
    expect(routed?.via.length ?? 0).toBeGreaterThan(0);
    expect(wireEnds(layout, near)?.via).toEqual([]);
    const end = layout.nodes.get("end");
    if (!end) throw new Error("missing end node");
    const moved = applyOverrides(
      layout,
      new Map([["end", { x: end.rect.x + 300, y: end.rect.y }]]),
    );
    expect(wireEnds(moved, skip)?.via.length ?? 0).toBeGreaterThan(0);
  });
});

describe("route displacement", () => {
  function setup() {
    const workflow = skipping();
    const layout = layoutGraph(workflow, new Map());
    const skip = workflow.wires[2];
    const end = layout.nodes.get("end");
    if (!skip || !end) throw new Error("missing wire or node");
    const base = wireEnds(layout, skip);
    const at = (dx: number, dy: number) =>
      wireEnds(
        applyOverrides(layout, new Map([["end", { x: end.rect.x + dx, y: end.rect.y + dy }]])),
        skip,
      );
    return { base, at };
  }

  it("keeps interior points displaced by the end node shift, weighted along the route", () => {
    const { base, at } = setup();
    const moved = at(40, 0);
    if (!base || !moved) throw new Error("missing ends");
    expect(moved.blend).toBe(1);
    const shifts = moved.via.map((p, i) => p.x - (base.via[i]?.x ?? 0));
    expect(shifts.length).toBeGreaterThan(0);
    for (const shift of shifts) {
      expect(shift).toBeGreaterThan(0);
      expect(shift).toBeLessThan(40);
    }
    const first = shifts[0] ?? 0;
    const last = shifts[shifts.length - 1] ?? 0;
    expect(last).toBeGreaterThan(first);
  });

  it("changes shape by a small amount for a small move, and fades out for a large one", () => {
    const { base, at } = setup();
    const small = at(9, 0);
    if (!base || !small) throw new Error("missing ends");
    const shape = (ends: typeof base) => ({ via: ends.via, blend: ends.blend });
    let worst = 0;
    for (let i = 0; i <= 50; i += 1) {
      const a = wirePoint(base.from, base.to, i / 50, shape(base));
      const b = wirePoint(small.from, small.to, i / 50, shape(small));
      worst = Math.max(worst, Math.hypot(a.x - b.x, a.y - b.y));
    }
    expect(worst).toBeLessThan(12);
    const far = at(0, -600);
    expect(far?.blend ?? 1).toBeLessThan(1);
  });
});
