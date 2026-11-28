import { describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "../api/schema";
import { centerOnRect, fitViewport, MAX_ZOOM, zoomAt } from "./camera";
import { edgePath, graphBounds, loopRoute } from "./edges";
import {
  boxFromPoints,
  boxToWorld,
  clipboardAllowed,
  helpRows,
  isMacPlatform,
  keyParts,
  nodesInBox,
  rectsIntersect,
  resolveShortcut,
  trackPointerDrag,
} from "./interaction";
import { layoutGraph, pruneSizes, sizesEqual } from "./layout";

const rects = new Map([
  ["a", { x: 0, y: 0, width: 100, height: 50 }],
  ["b", { x: 200, y: 0, width: 100, height: 50 }],
  ["c", { x: 0, y: 200, width: 100, height: 50 }],
]);

describe("box select math", () => {
  it("normalizes a box drawn in any direction", () => {
    expect(boxFromPoints({ x: 50, y: 40 }, { x: 10, y: 5 })).toEqual({
      x: 10,
      y: 5,
      width: 40,
      height: 35,
    });
  });

  it("maps a screen box to world space with pan and zoom", () => {
    const world = boxToWorld({ x: 120, y: 70, width: 100, height: 50 }, { x: 20, y: 10, k: 2 });
    expect(world).toEqual({ x: 50, y: 30, width: 50, height: 25 });
  });

  it("selects nodes that touch the box, not only nodes inside it", () => {
    expect(
      rectsIntersect({ x: 0, y: 0, width: 100, height: 50 }, { x: 90, y: 40, width: 5, height: 5 }),
    ).toBe(true);
    expect(nodesInBox(rects, { x: 90, y: 40, width: 150, height: 5 })).toEqual(["a", "b"]);
    expect(nodesInBox(rects, { x: 101, y: 51, width: 50, height: 50 })).toEqual([]);
    expect(nodesInBox(rects, { x: -10, y: -10, width: 400, height: 400 })).toEqual(["a", "b", "c"]);
  });
});

describe("camera math", () => {
  it("fits content into the frame and centers it", () => {
    const view = fitViewport({ width: 800, height: 400 }, { width: 400, height: 400 });
    expect(view.k).toBe(0.5);
    expect(view.x).toBe(0);
    expect(view.y).toBe(100);
  });

  it("does not zoom in past 1 when the content is small", () => {
    expect(fitViewport({ width: 100, height: 100 }, { width: 1000, height: 1000 }).k).toBe(1);
  });

  it("centers a rect at a given zoom", () => {
    const view = centerOnRect(
      { x: 100, y: 50, width: 200, height: 100 },
      { width: 600, height: 400 },
      1,
    );
    expect(view).toEqual({ k: 1, x: 100, y: 100 });
  });

  it("keeps the point under the cursor fixed when zooming", () => {
    const start = { x: 10, y: 20, k: 1 };
    const next = zoomAt(start, 2, 100, 100);
    expect((100 - next.x) / next.k).toBeCloseTo((100 - start.x) / start.k);
    expect(zoomAt(start, 100, 0, 0).k).toBe(MAX_ZOOM);
  });
});

const bounds = graphBounds([
  { x: 0, y: 0, width: 100, height: 50 },
  { x: 200, y: 100, width: 100, height: 50 },
]);

describe("loop route", () => {
  it("measures the graph bounds", () => {
    expect(bounds).toEqual({ top: 0, bottom: 150 });
    expect(graphBounds([])).toEqual({ top: 0, bottom: 0 });
  });

  it("arcs above the graph for an upper back edge and keeps both ends", () => {
    const route = loopRoute({ x: 300, y: 20 }, { x: 0, y: 20 }, bounds);
    expect(route.above).toBe(true);
    expect(route.mid.y).toBeLessThan(bounds.top);
    expect(route.path.startsWith("M300,20 ")).toBe(true);
    expect(route.path.endsWith(" 0,20")).toBe(true);
  });

  it("arcs below the graph for a lower back edge", () => {
    const route = loopRoute({ x: 300, y: 130 }, { x: 0, y: 130 }, bounds);
    expect(route.above).toBe(false);
    expect(route.mid.y).toBeGreaterThan(bounds.bottom);
  });

  it("keeps the forward edge as an S curve", () => {
    expect(edgePath({ x: 0, y: 0 }, { x: 100, y: 50 })).toBe("M0,0 C50,0 50,50 100,50");
  });
});

describe("shortcut rows", () => {
  it("lists only the actions that apply in run mode", () => {
    const run = helpRows(true).map((row) => row.action);
    expect(run).toContain("Pan");
    expect(run).not.toContain("Paste");
    expect(helpRows(false).length).toBeGreaterThan(run.length);
  });
});

describe("key labels", () => {
  it("shows Cmd on macOS and Ctrl elsewhere", () => {
    expect(keyParts("mod+shift+z", true)).toEqual(["Cmd", "Shift", "Z"]);
    expect(keyParts("mod+shift+z", false)).toEqual(["Ctrl", "Shift", "Z"]);
    expect(keyParts("delete", true)).toEqual(["Del"]);
    expect(keyParts("shift", false)).toEqual(["Shift"]);
  });

  it("detects a macOS platform string", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("iPad")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
    expect(isMacPlatform("Win32")).toBe(false);
  });
});

const nodes: readonly Node[] = [
  { id: "a", kind: "trigger" },
  { id: "b", kind: "join" },
  { id: "c", kind: "join" },
];
const edges: readonly Edge[] = [
  { source: "a", target: "b" },
  { source: "b", target: "c", when: "ok" },
];

describe("layoutGraph", () => {
  it("places nodes left to right without overlap", () => {
    const { rects } = layoutGraph(nodes, edges, new Map());
    const [a, b, c] = ["a", "b", "c"].map((id) => rects.get(id));
    expect(a && b && c).toBeTruthy();
    if (!a || !b || !c) return;
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(c.x).toBeGreaterThanOrEqual(b.x + b.width);
  });

  it("uses the measured size and moves the next rank when a node grows", () => {
    const small = layoutGraph(nodes, edges, new Map());
    const big = layoutGraph(nodes, edges, new Map([["a", { width: 400, height: 300 }]]));
    expect(big.rects.get("a")?.width).toBe(400);
    expect(big.rects.get("a")?.height).toBe(300);
    expect(big.rects.get("b")?.x).toBeGreaterThan(small.rects.get("b")?.x ?? 0);
  });

  it("accepts a loop edge", () => {
    const loop: readonly Edge[] = [...edges, { source: "c", target: "a", loop: true }];
    expect(layoutGraph(nodes, loop, new Map()).rects.size).toBe(3);
  });
});

describe("sizesEqual", () => {
  const one = new Map([["a", { width: 10, height: 20 }]]);
  it("is true for equal content", () => {
    expect(sizesEqual(one, new Map([["a", { width: 10, height: 20 }]]))).toBe(true);
  });
  it("is false for a changed size or key set", () => {
    expect(sizesEqual(one, new Map([["a", { width: 11, height: 20 }]]))).toBe(false);
    expect(sizesEqual(one, new Map())).toBe(false);
  });
});

const press = (name: string, extra: Partial<Record<string, boolean>> = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...extra,
});
const open = { editable: true, typing: false, form: false };

describe("keyboard shortcut guards", () => {
  it("applies the text entry and form guards before every key", () => {
    const typing = { editable: true, typing: true, form: false };
    const form = { editable: true, typing: false, form: true };
    const locked = { editable: false, typing: false, form: false };
    expect(resolveShortcut(press("Escape"), typing)).toBeNull();
    expect(resolveShortcut(press("Escape"), form)).toBeNull();
    expect(resolveShortcut(press("z", { ctrlKey: true }), form)).toBeNull();
    expect(resolveShortcut(press("Delete"), form)).toBeNull();
    expect(resolveShortcut(press("Escape"), open)).toBe("escape");
    expect(resolveShortcut(press("Escape"), locked)).toBe("escape");
  });

  it("maps undo, redo, and delete when editing is allowed", () => {
    expect(resolveShortcut(press("z", { ctrlKey: true }), open)).toBe("undo");
    expect(resolveShortcut(press("Z", { ctrlKey: true, shiftKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("y", { metaKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("Delete"), open)).toBe("delete");
    expect(resolveShortcut(press("Backspace"), open)).toBe("delete");
    expect(resolveShortcut(press("a"), open)).toBeNull();
  });

  it("maps select all and duplicate with a modifier only", () => {
    expect(resolveShortcut(press("a", { ctrlKey: true }), open)).toBe("selectAll");
    expect(resolveShortcut(press("d", { metaKey: true }), open)).toBe("duplicate");
    expect(resolveShortcut(press("d"), open)).toBeNull();
    expect(
      resolveShortcut(press("a", { ctrlKey: true }), { editable: true, typing: true, form: false }),
    ).toBeNull();
    expect(
      resolveShortcut(press("d", { ctrlKey: true }), {
        editable: false,
        typing: false,
        form: false,
      }),
    ).toBeNull();
  });

  it("ignores edit keys while typing, in read-only view, and in run mode", () => {
    const typing = { editable: true, typing: true, form: false };
    const locked = { editable: false, typing: false, form: false };
    expect(resolveShortcut(press("z", { ctrlKey: true }), typing)).toBeNull();
    expect(resolveShortcut(press("Backspace"), typing)).toBeNull();
    expect(resolveShortcut(press("z", { ctrlKey: true }), locked)).toBeNull();
    expect(resolveShortcut(press("Delete"), locked)).toBeNull();
    expect(clipboardAllowed(open)).toBe(true);
    expect(clipboardAllowed(typing)).toBe(false);
    expect(clipboardAllowed(locked)).toBe(false);
  });
});

describe("pointer drag primitive", () => {
  const point = (type: string) => Object.assign(new Event(type), { clientX: 3, clientY: 4 });

  it("reports moves and ends once on pointerup", () => {
    const target = new EventTarget();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    trackPointerDrag(target, { onMove, onEnd });
    target.dispatchEvent(point("pointermove"));
    target.dispatchEvent(point("pointerup"));
    target.dispatchEvent(point("pointermove"));
    target.dispatchEvent(point("pointerup"));
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ cancelled: false });
  });

  it("ends as cancelled on pointercancel and removes its listeners", () => {
    const target = new EventTarget();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    trackPointerDrag(target, { onMove, onEnd });
    target.dispatchEvent(point("pointercancel"));
    target.dispatchEvent(point("pointermove"));
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ cancelled: true });
    expect(onMove).not.toHaveBeenCalled();
  });

  it("removes its listeners without ending when stopped", () => {
    const target = new EventTarget();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const stop = trackPointerDrag(target, { onMove, onEnd });
    stop();
    target.dispatchEvent(point("pointermove"));
    target.dispatchEvent(point("pointerup"));
    expect(onMove).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe("node size pruning", () => {
  const sizes = new Map([
    ["a", { width: 1, height: 2 }],
    ["b", { width: 3, height: 4 }],
  ]);

  it("drops sizes of deleted nodes", () => {
    expect([...pruneSizes(sizes, new Set(["a"])).keys()]).toEqual(["a"]);
  });

  it("returns the same map when every node is known", () => {
    expect(pruneSizes(sizes, new Set(["a", "b", "c"]))).toBe(sizes);
  });
});
