import { describe, expect, it } from "vitest";
import { layoutGraph } from "../layout/layout";
import { endNode, flow, startNode } from "../test-support";
import { nodesInBox } from "./box-select";

describe("box select", () => {
  it("picks the nodes that the box touches in either direction", () => {
    const layout = layoutGraph(flow([startNode("s", []), endNode("e", [])]), new Map());
    const s = layout.nodes.get("s")?.rect;
    expect(s).toBeDefined();
    if (!s) return;
    const inside = { x: s.x + 5, y: s.y + 5 };
    const corner = { x: s.x + 20, y: s.y + 20 };
    expect(nodesInBox(layout, inside, corner)).toEqual(["s"]);
    expect(nodesInBox(layout, corner, inside)).toEqual(["s"]);
    expect(nodesInBox(layout, { x: -900, y: -900 }, { x: -800, y: -800 })).toEqual([]);
  });
});
