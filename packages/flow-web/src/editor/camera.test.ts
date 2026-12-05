import { describe, expect, it } from "vitest";
import { anchorView } from "./camera";

describe("camera anchor", () => {
  it("moves the view so that the toggled node keeps its screen position", () => {
    const view = { x: 100, y: 50, k: 0.5 };
    const before = { x: 200, y: 100, width: 800, height: 400 };
    const after = { x: 320, y: 140, width: 248, height: 120 };
    const next = anchorView(view, before, after);
    const screen = (v: typeof view, r: typeof before) => [v.x + r.x * v.k, v.y + r.y * v.k];
    expect(screen(next, after)).toEqual(screen(view, before));
    expect(next.k).toBe(view.k);
  });
});
