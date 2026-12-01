import { describe, expect, it } from "vitest";
import { opensOnProblem, seesFirstProblem } from "./advanced";

describe("advanced panel auto open", () => {
  it("opens once when a problem appears in a closed panel", () => {
    expect(opensOnProblem(true, false, false)).toBe(true);
  });

  it("does not reopen after the owner closes the panel while the problem stays", () => {
    expect(opensOnProblem(true, false, true)).toBe(false);
  });

  it("does nothing when the panel is open or no problem exists", () => {
    expect(opensOnProblem(true, true, false)).toBe(false);
    expect(opensOnProblem(false, false, false)).toBe(false);
  });

  it("records the first problem also when the panel is already open", () => {
    expect(seesFirstProblem(true, false)).toBe(true);
    expect(seesFirstProblem(true, true)).toBe(false);
    expect(seesFirstProblem(false, false)).toBe(false);
  });
});
