import { expect, it } from "vitest";
import { fitWidths } from "./pill-widths";

it("keeps natural widths when the pills fit", () => {
  expect(fitWidths([72, 90], 232, 8)).toEqual([72, 90]);
  expect(fitWidths([], 232, 8)).toEqual([]);
});

it("shrinks only the long pills and keeps the total inside the strip", () => {
  const widths = fitWidths([72, 200, 200], 232, 8);
  expect(widths[0]).toBe(72);
  expect(widths[1]).toBe(widths[2]);
  expect(widths.reduce((sum, w) => sum + w, 0) + 16).toBeLessThanOrEqual(232);
});

it("never goes below the floor", () => {
  const widths = fitWidths(
    Array.from({ length: 20 }, () => 80),
    232,
    8,
  );
  expect(Math.min(...widths)).toBe(16);
});
