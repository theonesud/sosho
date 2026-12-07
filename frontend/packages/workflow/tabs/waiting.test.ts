import { describe, expect, it } from "vitest";
import { createPollGate } from "./waiting";

describe("J18 the waiting poll ignores overlap and stale answers", () => {
  it("skips a tick while a poll is in flight and drops an old answer after a forced poll", () => {
    const gate = createPollGate();
    const first = gate.start(false);
    expect(first).toBe(1);
    expect(gate.start(false)).toBeNull();
    const forced = gate.start(true);
    expect(forced).toBe(2);
    expect(gate.isCurrent(1)).toBe(false);
    gate.finish(1);
    expect(gate.start(false)).toBeNull();
    expect(gate.isCurrent(2)).toBe(true);
    gate.finish(2);
    expect(gate.start(false)).toBe(3);
  });
});
