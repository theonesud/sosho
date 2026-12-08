import { expect, it } from "vitest";
import { agentNode, endNode, makeWorkflow, port, startNode } from "../model/test-support";
import { layoutGraph } from "./layout";
import { almostCovers, BELOW_GAP, clearShift, nudgePoints, placeBelow } from "./placement";
import { NO_OVERRIDES, resolvePositions } from "./positions";

const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 });

it("nudges a new node or a pasted group off a near-total overlap", () => {
  expect(almostCovers(box(0, 0), box(10, 5))).toBe(true);
  expect(almostCovers(box(0, 0), box(90, 0))).toBe(false);
  expect(clearShift([box(500, 500)], [box(0, 0)])).toBe(0);
  expect(clearShift([box(0, 0)], [box(0, 0)])).toBeGreaterThan(0);
  const stuck = clearShift([box(0, 0)], [box(0, 0)]);
  expect(almostCovers(box(stuck, stuck), box(0, 0))).toBe(false);
  const points = new Map([
    ["a", { x: 0, y: 0 }],
    ["b", { x: 300, y: 0 }],
  ]);
  const group = nudgePoints([{ x: 0, y: 0, width: 264, height: 120 }], points);
  const shift = (group.get("a")?.x ?? 0) - 0;
  expect(shift).toBeGreaterThan(0);
  expect(group.get("b")).toEqual({ x: 300 + shift, y: shift });
  expect(nudgePoints([], points)).toBe(points);
});

function flow(extra: readonly string[], wired: boolean) {
  const nodes = [
    startNode("s", [port("topic")]),
    ...extra.map((id) => agentNode(id, "Write {topic}")),
    endNode("e", []),
  ];
  const wires = wired
    ? [{ from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" }]
    : [];
  return layoutGraph({ ...makeWorkflow(nodes), wires }, new Map());
}

it("keeps every existing node in place after an add, a wire, or a delete", () => {
  const first = resolvePositions(flow(["a"], false), NO_OVERRIDES, null);
  const at = (r: typeof first, id: string) => r.layout.nodes.get(id)?.rect;
  const added = resolvePositions(flow(["a", "b"], false), NO_OVERRIDES, first.frozen);
  const wired = resolvePositions(flow(["a", "b"], true), NO_OVERRIDES, added.frozen);
  const deleted = resolvePositions(flow(["b"], true), NO_OVERRIDES, wired.frozen);
  for (const id of ["s", "a", "e"]) {
    expect(at(added, id)).toMatchObject({
      x: at(first, id)?.x,
      y: at(first, id)?.y,
    });
    expect(at(wired, id)).toMatchObject({
      x: at(first, id)?.x,
      y: at(first, id)?.y,
    });
  }
  for (const id of ["s", "e"]) {
    expect(at(deleted, id)).toMatchObject({
      x: at(first, id)?.x,
      y: at(first, id)?.y,
    });
  }
  const fresh = at(added, "b");
  const old = [...["s", "a", "e"]].map((id) => at(added, id));
  expect(fresh).toBeDefined();
  expect(old.every((rect) => rect && fresh && !almostCovers(rect, fresh))).toBe(true);
  const dragged = resolvePositions(
    flow(["a", "b"], true),
    new Map([["a", { x: 7, y: 9 }]]),
    wired.frozen,
  );
  expect(at(dragged, "a")).toMatchObject({ x: 7, y: 9 });
  expect(at(dragged, "s")).toMatchObject({ x: at(first, "s")?.x });
});

it("places a new node below the anchor and clear of every card", () => {
  const size = { width: 100, height: 50 };
  const top = box(0, 0);
  expect(placeBelow(top, [top], size)).toEqual({ x: 0, y: 50 + BELOW_GAP });
  const blocker = box(0, 50 + BELOW_GAP);
  const moved = placeBelow(top, [top, blocker], size);
  expect(moved).toEqual({ x: 0, y: 100 + 2 * BELOW_GAP });
  const low = box(300, 400);
  expect(placeBelow(null, [top, low], size)).toEqual({ x: 300, y: 450 + BELOW_GAP });
  expect(placeBelow(null, [], size)).toBeNull();
});
