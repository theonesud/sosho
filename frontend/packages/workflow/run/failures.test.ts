import { describe, expect, it } from "vitest";
import { failureOf, NO_FAILURES, reduceFailures } from "./failures";

describe("run failures", () => {
  it("keeps each source apart and clears a failure on a later load", () => {
    let state = reduceFailures(NO_FAILURES, { type: "failed", source: "detail", message: "a" });
    state = reduceFailures(state, { type: "failed", source: "requests", message: "b" });
    expect(failureOf(state)).toBe("a");

    state = reduceFailures(state, { type: "loaded", source: "requests" });
    expect(failureOf(state)).toBe("a");

    state = reduceFailures(state, { type: "loaded", source: "detail" });
    expect(failureOf(state)).toBeNull();
    expect(reduceFailures(state, { type: "loaded", source: "detail" })).toBe(state);

    state = reduceFailures(state, { type: "failed", source: "requests", message: "c" });
    expect(failureOf(state)).toBe("c");

    state = reduceFailures(state, { type: "failed", source: "stream", message: "s" });
    state = reduceFailures(state, { type: "loaded", source: "requests" });
    expect(failureOf(state)).toBe("s");
    state = reduceFailures(state, { type: "loaded", source: "stream" });
    expect(failureOf(state)).toBeNull();
  });
});
