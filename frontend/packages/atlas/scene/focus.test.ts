import { describe, expect, it } from "vitest";
import { containerFocusRect, SYMBOL_FOCUS_ZOOM } from "./focus";

describe("container focus rect", () => {
  it("adds a fixed margin for any container size", () => {
    const big = { x: 100, y: 200, width: 4000, height: 2000 };
    const small = { x: 10, y: 20, width: 120, height: 80 };

    expect(containerFocusRect(big)).toEqual({
      x: 68,
      y: 168,
      width: 4064,
      height: 2064,
    });
    expect(containerFocusRect(small)).toEqual({
      x: -22,
      y: -12,
      width: 184,
      height: 144,
    });
    expect(containerFocusRect(big).width - big.width).toBe(
      containerFocusRect(small).width - small.width,
    );
    expect(SYMBOL_FOCUS_ZOOM).toBe(0.35);
  });
});
