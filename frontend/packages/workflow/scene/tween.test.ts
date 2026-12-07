import { expect, it } from "vitest";
import { subWorkflow } from "../model/test-support";
import { layoutGraph } from "./layout";
import { applyOverrides, moveGroup, NO_OVERRIDES } from "./positions";
import { mixLayout, mixRect, sameRects } from "./tween";

it("glides moved nodes between two layouts and leaves the rest alone", () => {
  const workflow = subWorkflow("w", ["topic"], ["topic"]);
  const tidy = layoutGraph(workflow, new Map());
  const start = tidy.nodes.get("start")?.rect;
  if (!start) throw new Error("no start node");
  const origins = new Map([["start", { x: start.x, y: start.y }]]);
  const moved = applyOverrides(tidy, moveGroup(tidy, NO_OVERRIDES, origins, { x: 100, y: 60 }));

  expect(sameRects(tidy, tidy)).toBe(true);
  expect(sameRects(tidy, moved)).toBe(false);
  expect(mixLayout(tidy, moved, 1)).toBe(moved);

  const half = mixLayout(tidy, moved, 0.5);
  expect(half.nodes.get("start")?.rect).toMatchObject({
    x: start.x + 50,
    y: start.y + 30,
  });
  expect(half.nodes.get("end")).toBe(moved.nodes.get("end"));
  expect(half.order).toBe(moved.order);
  expect(mixLayout(tidy, moved, 0).nodes.get("start")?.rect).toEqual(start);

  const fresh = mixLayout(layoutGraph({ ...workflow, nodes: [] }, new Map()), tidy, 0.3);
  expect(fresh.nodes.get("start")).toBe(tidy.nodes.get("start"));

  const from = { x: 0, y: 0, width: 10, height: 10 };
  const to = { x: 100, y: 50, width: 30, height: 20 };
  expect(mixRect(from, to, 0.5)).toEqual({
    x: 50,
    y: 25,
    width: 20,
    height: 15,
  });
  expect(mixRect(from, to, 1)).toBe(to);
});
