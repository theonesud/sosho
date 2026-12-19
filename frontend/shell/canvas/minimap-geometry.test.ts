import { describe, expect, it } from "vitest";
import {
  clampPoint,
  minimapRects,
  padRect,
  rectsPath,
  unionRect,
  viewportRect,
} from "./minimap-geometry";

describe("minimap geometry", () => {
  it("shows the visible world area for a view", () => {
    expect(viewportRect({ x: -100, y: -50, k: 2 }, { width: 800, height: 400 })).toEqual({
      x: 50,
      y: 25,
      width: 400,
      height: 200,
    });
  });

  it("joins the content and the viewport into one box", () => {
    const content = { x: 0, y: 0, width: 100, height: 100 };
    const view = { x: 50, y: -20, width: 100, height: 50 };
    expect(unionRect(content, view)).toEqual({ x: 0, y: -20, width: 150, height: 120 });
  });

  it("pads a box and clamps a point into it", () => {
    const padded = padRect({ x: 0, y: 0, width: 100, height: 50 }, 0.1);
    expect(padded).toEqual({ x: -10, y: -5, width: 120, height: 60 });
    expect(clampPoint({ x: 500, y: -500 }, padded)).toEqual({ x: 110, y: -5 });
  });

  it("draws every rectangle in one path", () => {
    const path = rectsPath([
      { x: 0, y: 0, width: 2, height: 3 },
      { x: 5, y: 5, width: 1, height: 1 },
    ]);
    expect(path).toBe("M0 0h2v3h-2zM5 5h1v1h-1z");
  });

  it("drops rectangles that cover most of the bounds", () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const root = { x: 0, y: 0, width: 90, height: 90 };
    const part = { x: 10, y: 10, width: 20, height: 20 };
    expect(minimapRects([root, part], bounds)).toEqual([part]);
    expect(minimapRects([root], { x: 0, y: 0, width: 0, height: 0 })).toEqual([root]);
  });
});
