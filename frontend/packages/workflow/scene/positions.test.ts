import { expect, it } from "vitest";
import { fitView } from "../../../shell/canvas/camera";
import { signatureOfWorkflow } from "../editor/use-signatures";
import type { Workflow } from "../model/schema/workflow";
import { subWorkflow, workflowNode } from "../model/test-support";
import { type GraphLayout, layoutGraph, type Rect, ROOT_MARGIN } from "./layout";
import {
  applyOverrides,
  moveGroup,
  moveNode,
  NO_OVERRIDES,
  nextScope,
  pruneOverrides,
} from "./positions";
import { sceneOf } from "./scene";

const INNER = subWorkflow("inner", ["topic"], ["topic"]);

function root(withEnd: boolean): Workflow {
  const frame = workflowNode("f", "inner", 1, signatureOfWorkflow(INNER));
  const base = subWorkflow("root", ["topic"], ["topic"]);
  const nodes = [base.nodes[0], frame, withEnd ? base.nodes[1] : undefined].flatMap((node) =>
    node ? [node] : [],
  );
  const wires = [{ from_node: "start", from_port: "topic", to_node: "f", to_port: "topic" }];
  return { id: "root", nodes, wires };
}

function laid(withEnd: boolean, collapsed: readonly string[] = []): GraphLayout {
  const resolve = (id: string, version: number) =>
    `${id}@${version}` === "inner@1" ? INNER : undefined;
  return layoutGraph(root(withEnd), new Map(), {
    frames: { resolve, collapsed: new Set(collapsed) },
  });
}

function rect(layout: GraphLayout, path: string): Rect {
  const found = layout.nodes.get(path)?.rect;
  if (!found) throw new Error(`no layout for ${path}`);
  return found;
}

it("keeps manual positions across edits, moves frame children with the frame, and clamps inner nodes", () => {
  const first = laid(true);
  expect(applyOverrides(first, NO_OVERRIDES)).toBe(first);

  let overrides = moveNode(first, NO_OVERRIDES, "start", { x: 700, y: 500 });
  const dragged = applyOverrides(first, overrides);
  expect(rect(dragged, "start")).toMatchObject({ x: 700, y: 500 });
  expect(rect(dragged, "end")).toEqual(rect(first, "end"));
  const scene = sceneOf(
    applyOverrides(first, moveNode(first, NO_OVERRIDES, "start", { x: -300, y: -120 })),
  );
  expect(
    rect(
      applyOverrides(first, moveNode(first, NO_OVERRIDES, "start", { x: -300, y: -120 })),
      "start",
    ),
  ).toMatchObject({ x: -300, y: -120 });
  expect(scene.bounds.x).toBe(-300 - ROOT_MARGIN);
  expect(scene.bounds.y).toBe(-120 - ROOT_MARGIN);
  expect(scene.edges.length).toBe(sceneOf(first).edges.length);
  const fitted = fitView(scene.bounds, { width: 1000, height: 800 });
  expect(fitted.x + scene.bounds.x * fitted.k).toBeGreaterThanOrEqual(-0.001);
  expect(fitted.y + scene.bounds.y * fitted.k).toBeGreaterThanOrEqual(-0.001);
  expect(sceneOf(first).bounds).toMatchObject({
    x: 0,
    y: 0,
    width: first.width,
    height: first.height,
  });

  const frameBefore = rect(first, "f");
  const childBefore = rect(first, "f/start");
  overrides = moveNode(dragged, overrides, "f", { x: frameBefore.x + 300, y: frameBefore.y + 40 });
  const frameMoved = applyOverrides(first, overrides);
  expect(rect(frameMoved, "f/start")).toMatchObject({
    x: childBefore.x + 300,
    y: childBefore.y + 40,
  });

  const frame = rect(frameMoved, "f");
  overrides = moveNode(frameMoved, overrides, "f/start", { x: -999, y: -999 });
  const clamped = applyOverrides(first, overrides);
  const child = rect(clamped, "f/start");
  expect(child.x).toBeGreaterThanOrEqual(frame.x);
  expect(child.y).toBeGreaterThan(frame.y);
  overrides = moveNode(clamped, overrides, "f/start", { x: 99999, y: 99999 });
  const farthest = rect(applyOverrides(first, overrides), "f/start");
  expect(farthest.x + farthest.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(farthest.y + farthest.height).toBeLessThanOrEqual(frame.y + frame.height);

  const relativeBefore = rect(applyOverrides(first, overrides), "f/start");
  overrides = moveNode(frameMoved, overrides, "f", { x: frameBefore.x + 100, y: frameBefore.y });
  const followed = applyOverrides(first, overrides);
  expect(rect(followed, "f/start").x - rect(followed, "f").x).toBe(relativeBefore.x - frame.x);

  const afterEdit = laid(false);
  const kept = pruneOverrides(overrides, afterEdit);
  expect([...kept.keys()].sort()).toEqual(["f", "f/start", "start"]);
  expect(rect(applyOverrides(afterEdit, kept), "start")).toMatchObject({ x: 700, y: 500 });
  expect(pruneOverrides(kept, afterEdit)).toBe(kept);

  const withoutStart = { ...root(false), nodes: root(false).nodes.filter((n) => n.id !== "start") };
  const gone = layoutGraph(withoutStart, new Map(), {
    frames: { resolve: () => INNER, collapsed: new Set() },
  });
  expect([...pruneOverrides(kept, gone).keys()]).not.toContain("start");

  const opened = nextScope(null, "root", 3, null);
  expect(nextScope(opened, "root", 3, null)).toBe(opened);
  expect(nextScope(opened, "root", 4, 4).id).toBe(opened.id);
  expect(nextScope(opened, "root", 2, 4).id).not.toBe(opened.id);
  expect(nextScope(opened, "other", 3, 3).id).not.toBe(opened.id);

  const collapsed = laid(false, ["f"]);
  expect([...pruneOverrides(kept, collapsed).keys()]).toContain("f/start");
});

it("moves a selected group by one delta, moves frame children only with their frame, and clamps", () => {
  const layout = laid(true);
  const origin = (path: string) => ({ x: rect(layout, path).x, y: rect(layout, path).y });
  const group = new Map([
    ["start", origin("start")],
    ["f", origin("f")],
    ["f/start", origin("f/start")],
  ]);
  const moved = applyOverrides(layout, moveGroup(layout, NO_OVERRIDES, group, { x: 120, y: 80 }));
  expect(rect(moved, "start")).toMatchObject({
    x: origin("start").x + 120,
    y: origin("start").y + 80,
  });
  expect(rect(moved, "f")).toMatchObject({ x: origin("f").x + 120, y: origin("f").y + 80 });
  expect(rect(moved, "f/start")).toMatchObject({
    x: origin("f/start").x + 120,
    y: origin("f/start").y + 80,
  });
  expect(rect(moved, "end")).toEqual(rect(layout, "end"));

  const single = new Map([["end", origin("end")]]);
  const alone = applyOverrides(layout, moveGroup(layout, NO_OVERRIDES, single, { x: -40, y: 10 }));
  expect(rect(alone, "end")).toMatchObject({ x: origin("end").x - 40, y: origin("end").y + 10 });
  expect(rect(alone, "start")).toEqual(rect(layout, "start"));

  const inner = new Map([["f/start", origin("f/start")]]);
  const pushed = applyOverrides(
    layout,
    moveGroup(layout, NO_OVERRIDES, inner, { x: 9999, y: 9999 }),
  );
  const frame = rect(layout, "f");
  const child = rect(pushed, "f/start");
  expect(child.x + child.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(child.y + child.height).toBeLessThanOrEqual(frame.y + frame.height);
});
