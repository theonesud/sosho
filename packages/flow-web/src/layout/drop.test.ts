import { describe, expect, it } from "vitest";
import { endNode, flow, port, startNode } from "../test-support";
import { dotNear, dropTarget } from "./drop";
import { dotPoint, layoutGraph } from "./layout";

function twoInputs() {
  const start = { ...startNode("s", [port("a")]), outputs: [port("a")] };
  const end = {
    ...endNode("e", [
      { name: "one", type: { kind: "text" } },
      { name: "two", type: { kind: "text" } },
    ]),
    inputs: [port("one"), port("two")],
  };
  return layoutGraph(flow([start, end], []), new Map());
}

describe("drop target", () => {
  it("picks the nearest input dot of the final layout, also when the pointer is a few pixels off", () => {
    const layout = twoInputs();
    const one = dotPoint(layout, "e", "in", "one");
    const two = dotPoint(layout, "e", "in", "two");
    expect(one && two).toBeTruthy();
    if (!one || !two) return;
    expect(dropTarget(layout, one)).toEqual({ node: "e", port: "one" });
    expect(dropTarget(layout, { x: two.x - 8, y: two.y + 4 })).toEqual({ node: "e", port: "two" });
  });

  it("ignores an output dot and a point far from every input dot", () => {
    const layout = twoInputs();
    const out = dotPoint(layout, "s", "out", "a");
    expect(out).toBeTruthy();
    if (!out) return;
    expect(dropTarget(layout, out)).toBeNull();
    expect(dotNear(layout, "out", { x: out.x + 6, y: out.y - 5 })).toEqual({
      node: "s",
      port: "a",
    });
    expect(dropTarget(layout, { x: -500, y: -500 })).toBeNull();
  });
});
