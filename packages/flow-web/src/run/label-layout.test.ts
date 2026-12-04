import { describe, expect, it } from "vitest";
import { CHIP_HEIGHT, placeLabels } from "./label-layout";

describe("placeLabels", () => {
  it("keeps labels that do not collide and stacks labels that do", () => {
    const placed = placeLabels([
      { id: "far", x: 400, y: 100, text: "far" },
      { id: "a", x: 100, y: 100, text: "otters" },
      { id: "b", x: 110, y: 104, text: "otters" },
      { id: "c", x: 105, y: 108, text: "tea" },
    ]);
    expect(placed.get("far")).toBe(100);
    expect(placed.get("a")).toBe(100);
    const second = placed.get("b") ?? 0;
    const third = placed.get("c") ?? 0;
    expect(second).toBeGreaterThanOrEqual(100 + CHIP_HEIGHT);
    expect(third).toBeGreaterThanOrEqual(second + CHIP_HEIGHT);
  });

  it("gives the same result for another input order", () => {
    const spots = [
      { id: "a", x: 0, y: 0, text: "one" },
      { id: "b", x: 0, y: 0, text: "two" },
    ];
    expect(placeLabels(spots)).toEqual(placeLabels([...spots].reverse()));
  });
});
