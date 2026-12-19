import { describe, expect, it } from "vitest";
import { stepCount, stepIndex } from "./tour-model";

describe("tour steps", () => {
  it("walks forward and wraps at the end", () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
  });

  it("walks back and wraps at the start", () => {
    expect(stepIndex(1, -1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
  });

  it("stays at zero without steps", () => {
    expect(stepIndex(0, 1, 0)).toBe(0);
  });

  it("counts from one", () => {
    expect(stepCount(2, 12)).toBe("3 / 12");
    expect(stepCount(14, 12)).toBe("3 / 12");
    expect(stepCount(0, 0)).toBe("0 / 0");
  });
});
