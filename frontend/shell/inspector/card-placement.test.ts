import { describe, expect, it } from "vitest";
import { chooseSide, panToShow, placeCard, unionOf, worldToScreen } from "./card-placement";

const bounds = { left: 300, top: 80, width: 900, height: 600 };
const card = { width: 352, height: 400 };

describe("card placement", () => {
  it("opens on the side with more free space", () => {
    const left = { left: 400, top: 200, width: 200, height: 80 };
    expect(placeCard({ target: left, bounds, card, gap: 12, previous: null }).side).toBe("right");
    const farRight = { left: 950, top: 200, width: 200, height: 80 };
    const placed = placeCard({ target: farRight, bounds, card, gap: 12, previous: null });
    expect(placed.side).toBe("left");
    expect(placed.x).toBe(950 - 12 - 352);
  });

  it("keeps the previous side while it still fits", () => {
    const target = { left: 500, top: 200, width: 100, height: 80 };
    expect(chooseSide({ target, bounds, card, gap: 12, previous: "left" })).toBe("right");
    const wide = { ...target, left: 700 };
    expect(chooseSide({ target: wide, bounds, card, gap: 12, previous: "right" })).toBe("right");
    expect(chooseSide({ target: wide, bounds, card, gap: 12, previous: "left" })).toBe("left");
  });

  it("clamps the card inside the bounds", () => {
    const target = { left: 1150, top: 640, width: 100, height: 60 };
    const placed = placeCard({ target, bounds, card, gap: 12, previous: null });
    expect(placed.x).toBeGreaterThanOrEqual(bounds.left);
    expect(placed.x + card.width).toBeLessThanOrEqual(bounds.left + bounds.width);
    expect(placed.y + card.height).toBeLessThanOrEqual(bounds.top + bounds.height);
    const above = placeCard({
      target: { left: 400, top: 0, width: 100, height: 60 },
      bounds,
      card,
      gap: 12,
      previous: null,
    });
    expect(above.y).toBe(bounds.top);
  });

  it("limits the height to the bounds", () => {
    const tall = { width: 352, height: 2000 };
    const placed = placeCard({
      target: { left: 400, top: 300, width: 100, height: 60 },
      bounds,
      card: tall,
      gap: 12,
      previous: null,
    });
    expect(placed.maxHeight).toBe(600);
    expect(placed.y).toBe(bounds.top);
  });

  it("pans the node and the card into view", () => {
    const target = { left: 1100, top: 300, width: 200, height: 80 };
    const placed = placeCard({ target, bounds, card, gap: 12, previous: null });
    const pan = panToShow(target, placed, card, bounds);
    expect(pan.dy).toBe(0);
    expect(pan.dx).toBe(-100);
    const outside = { left: 100, top: 300, width: 100, height: 80 };
    const there = placeCard({ target: outside, bounds, card, gap: 12, previous: null });
    expect(panToShow(outside, there, card, bounds).dx).toBe(200);
  });

  it("maps a world rect to the screen", () => {
    expect(worldToScreen({ x: 10, y: 20, k: 2 }, { x: 5, y: 5, width: 10, height: 4 })).toEqual({
      left: 20,
      top: 30,
      width: 20,
      height: 8,
    });
  });
});

describe("union", () => {
  it("covers every rect", () => {
    expect(unionOf([])).toBeNull();
    expect(
      unionOf([
        { x: 0, y: 10, width: 5, height: 5 },
        { x: 20, y: 0, width: 5, height: 5 },
      ]),
    ).toEqual({ x: 0, y: 0, width: 25, height: 15 });
  });
});
