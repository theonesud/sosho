import { describe, expect, it } from "vitest";
import { layoutGraph, NODE_WIDTH, type Rect } from "../layout/layout";
import { endNode, flow, port, startNode, TEXT_TYPE, workflowNode } from "../test-support";
import {
  CHIP_HEIGHT,
  chipWidth,
  type LabelSpot,
  labelObstacles,
  placeLabels,
} from "./label-layout";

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

describe("placeLabels", () => {
  it("keeps labels that do not collide and stacks labels that do", () => {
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
  });

  it("gives the same result for another input order", () => {
    const spots = [
      spot("a", "one", { x: 0, y: 0 }, { x: 100, y: 0 }),
      spot("b", "two", { x: 0, y: 0 }, { x: 100, y: 0 }),
    ];
    expect(placeLabels(spots)).toEqual(placeLabels([...spots].reverse()));
  });

  it("moves a label along the wire when a node covers its middle", () => {
    const node: Rect = { x: 150, y: 60, width: 100, height: 80 };
    const from = { x: 0, y: 100 };
    const to = { x: 400, y: 100 };
    const at = placeLabels([spot("w", "value", from, to, [node])]).get("w");
    expect(at).toBeDefined();
    if (!at) return;
    expect(overlaps(at, "value", node)).toBe(false);
  });

  it("never covers a node or a frame in a laid out graph", () => {
    const inner = flow(
      [startNode("s", [port("x")]), endNode("e", [{ name: "x", type: TEXT_TYPE }])],
      [{ from_node: "s", from_port: "x", to_node: "e", to_port: "x" }],
    );
    const sub = workflowNode("f", "inner", 1, { inputs: [port("x")], outputs: [port("x")] });
    const top = flow(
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
      list.map((wire) => {
        const from = layout.nodes.get(`${prefix}${wire.from_node}`);
        const to = layout.nodes.get(`${prefix}${wire.to_node}`);
        return spot(
          `${prefix}${wire.from_node}.${wire.to_node}`,
          text,
          { x: (from?.rect.x ?? 0) + NODE_WIDTH, y: (from?.rect.y ?? 0) + 60 },
          { x: to?.rect.x ?? 0, y: (to?.rect.y ?? 0) + 60 },
          [...labelObstacles(layout, prefix)],
        );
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
});
