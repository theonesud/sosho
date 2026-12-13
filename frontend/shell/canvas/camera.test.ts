import { describe, expect, it } from "vitest";
import { isBoxDrag, nodesInBox, screenBox } from "./box-select";
import {
  anchorView,
  CANVAS_FIT_INSET,
  centerView,
  fitView,
  frameDims,
  layoutMove,
  panStarted,
  panView,
  revealView,
  toWorld,
  ZOOM_IN,
  ZOOM_OUT,
  zoomAt,
} from "./camera";
import type { Scene } from "./scene";

describe("canvas camera", () => {
  it("keeps the toggled node at its screen position when the camera anchors", () => {
    const view = { x: 100, y: 50, k: 0.5 };
    const before = { x: 200, y: 100, width: 800, height: 400 };
    const after = { x: 320, y: 140, width: 248, height: 120 };
    const next = anchorView(view, before, after);
    const screen = (v: typeof view, r: typeof before) => [v.x + r.x * v.k, v.y + r.y * v.k];
    expect(screen(next, after)).toEqual(screen(view, before));
    expect(next.k).toBe(view.k);
  });

  it("fits, zooms, pans, and decides the layout move, then selects the nodes in a box", () => {
    expect(fitView({ width: 0, height: 10 }, { width: 100, height: 100 })).toEqual({
      x: 0,
      y: 0,
      k: 1,
    });
    expect(fitView({ width: 200, height: 100 }, { width: 100, height: 100 })).toEqual({
      k: 0.5,
      x: 0,
      y: 25,
    });
    expect(fitView({ width: 10, height: 10 }, { width: 100, height: 100 }).k).toBe(1);
    expect(fitView({ width: 100000, height: 10 }, { width: 100, height: 100 }).k).toBe(0.2);
    expect(
      fitView({ width: 100000, height: 10 }, { width: 100, height: 100 }, undefined, {
        min: 0.04,
        max: 3,
      }).k,
    ).toBe(0.04);
    const insetView = fitView(
      { width: 200, height: 600 },
      { width: 800, height: 700 },
      CANVAS_FIT_INSET,
    );
    expect(insetView.y).toBeGreaterThanOrEqual(CANVAS_FIT_INSET.top);
    expect(frameDims(1000, 600, true)).toEqual({ width: 620, height: 600 });
    expect(frameDims(300, 600, true)).toEqual({ width: 200, height: 600 });
    expect(frameDims(1000, 600, false).width).toBe(1000);

    const view = { x: 10, y: 20, k: 1 };
    const zoomed = zoomAt(view, ZOOM_IN, { x: 110, y: 120 });
    expect(zoomed.k).toBe(1.25);
    expect(zoomed).toEqual({ k: 1.25, x: -15, y: -5 });
    expect(zoomAt(view, 100, { x: 0, y: 0 }).k).toBe(2);
    expect(zoomAt(zoomAt(view, 0.01, { x: 0, y: 0 }), ZOOM_OUT, { x: 0, y: 0 }).k).toBe(0.2);
    expect(zoomAt(view, 100, { x: 0, y: 0 }, { min: 0.04, max: 3 }).k).toBe(3);
    expect(zoomAt(view, 0.01, { x: 0, y: 0 }, { min: 0.04, max: 3 }).k).toBe(0.04);
    expect(panStarted(1, 1)).toBe(false);
    expect(panStarted(3, 3)).toBe(true);
    expect(panView(view, 5, -5)).toEqual({ x: 15, y: 15, k: 1 });
    const frame = { left: 100, top: 50 };
    expect(toWorld({ x: 20, y: 10, k: 2 }, frame, 160, 90)).toEqual({ x: 20, y: 15 });

    const base = { anchored: false, fitted: false, moved: false };
    expect(layoutMove(base)).toBe("fit-first");
    expect(layoutMove({ ...base, anchored: true })).toBe("fit-first");
    expect(layoutMove({ ...base, fitted: true })).toBe("keep");
    expect(layoutMove({ ...base, fitted: true, moved: true })).toBe("keep");
    expect(layoutMove({ anchored: true, fitted: true, moved: true })).toBe("anchor");

    const rect = (x: number) => ({ x, y: 0, width: 10, height: 10 });
    const scene: Scene = {
      nodes: new Map([
        ["a", { id: "a", rect: rect(0), boxable: true }],
        ["b", { id: "b", rect: rect(50), boxable: true }],
        ["c", { id: "c", rect: rect(5), boxable: false }],
      ]),
      edges: [],
      anchors: [],
      bounds: { x: 0, y: 0, width: 100, height: 100 },
    };
    expect(nodesInBox(scene, { x: 8, y: 8 }, { x: -5, y: -5 })).toEqual(["a"]);
    expect(nodesInBox(scene, { x: -5, y: -5 }, { x: 60, y: 20 })).toEqual(["a", "b"]);
    expect(isBoxDrag({ x: 0, y: 0 }, { x: 2, y: 1 })).toBe(false);
    expect(isBoxDrag({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(true);
    expect(screenBox({ x: 50, y: 40 }, { x: 30, y: 70 }, frame)).toEqual({
      x: -70,
      y: -10,
      width: 20,
      height: 30,
    });
  });
});

describe("revealView", () => {
  const frame = { width: 800, height: 600 };
  const inset = { top: 76, bottom: 56, left: 24, right: 24 };
  const view = { x: 0, y: 0, k: 0.5 };
  it("keeps the view when the card is inside the margins", () => {
    const rect = { x: 100, y: 200, width: 264, height: 100 };
    expect(revealView(view, rect, frame, inset)).toBe(view);
  });
  it("pans up by the missing amount and keeps the zoom", () => {
    const rect = { x: 100, y: 1000, width: 264, height: 120 };
    const next = revealView(view, rect, frame, inset);
    expect(next.k).toBe(0.5);
    expect(next.x).toBe(0);
    expect(next.y + (1000 + 120) * 0.5).toBe(600 - 56);
  });
  it("pans back when the card is above or left of the margins", () => {
    const next = revealView(
      { x: -400, y: -300, k: 1 },
      { x: 100, y: 100, width: 100, height: 50 },
      frame,
      inset,
    );
    expect(next.x + 100).toBe(24);
    expect(next.y + 100).toBe(76);
  });
});

describe("centerView", () => {
  it("puts the middle of the card in the middle of the frame and keeps the zoom", () => {
    const rect = { x: 100, y: 200, width: 200, height: 100 };
    const next = centerView({ x: 5, y: 9, k: 0.5 }, rect, { width: 800, height: 600 });
    expect(next.k).toBe(0.5);
    expect(next.x + (100 + 100) * 0.5).toBe(400);
    expect(next.y + (200 + 50) * 0.5).toBe(300);
  });

  it("raises the zoom to minZoom when specified", () => {
    const rect = { x: 100, y: 200, width: 200, height: 100 };
    const raised = centerView({ x: 0, y: 0, k: 0.2 }, rect, { width: 800, height: 600 }, 0.85, {
      min: 0.04,
      max: 3,
    });
    expect(raised.k).toBe(0.85);
    expect(raised.x + (100 + 100) * 0.85).toBe(400);
    expect(raised.y + (200 + 50) * 0.85).toBe(300);

    const kept = centerView({ x: 0, y: 0, k: 1.5 }, rect, { width: 800, height: 600 }, 0.85, {
      min: 0.04,
      max: 3,
    });
    expect(kept.k).toBe(1.5);
  });
});
