import { describe, expect, it } from "vitest";
import { failureGate, functionKey, PARSE_DELAY_MS } from "./use-signatures";

describe("signature loading rules", () => {
  it("shows a repeated failure once until a success resets it, with a short debounce", () => {
    const gate = failureGate();
    expect(gate.shouldShow("parse failed")).toBe(true);
    expect(gate.shouldShow("parse failed")).toBe(false);
    expect(gate.shouldShow("other")).toBe(true);
    gate.reset();
    expect(gate.shouldShow("other")).toBe(true);
    expect(PARSE_DELAY_MS).toBeGreaterThan(0);
    expect(PARSE_DELAY_MS).toBeLessThanOrEqual(1000);
    expect(functionKey("code:inline", { code: "x" })).toBe("code:inline|x");
  });
});
