import { describe, expect, it } from "vitest";
import type { CheckResult } from "../model/schema/workflow";
import { CHECK_DELAY_MS, checkDelay, NO_CHECK, reduceCheck } from "./draft-check";

function result(message: string): CheckResult {
  return {
    problems: [
      {
        code: "x",
        message,
        node: null,
        port: null,
        wire: null,
        field: null,
        severity: "error",
      },
    ],
    derived: {},
    updates: {},
  };
}

describe("draft check", () => {
  it("runs the first check at once and later checks after the delay", () => {
    expect(checkDelay(false, true)).toBe(0);
    expect(checkDelay(true, false)).toBe(0);
    expect(checkDelay(true, true)).toBe(CHECK_DELAY_MS);
    expect(CHECK_DELAY_MS).toBe(150);
  });

  it("ignores a stale answer, keeps the last result on a failure, and takes the newest answer", () => {
    let state = reduceCheck(NO_CHECK, { type: "sent", ticket: 1 });
    state = reduceCheck(state, { type: "sent", ticket: 2 });
    state = reduceCheck(state, { type: "received", ticket: 1, result: result("old") });
    expect(state.result).toBeNull();
    state = reduceCheck(state, { type: "received", ticket: 2, result: result("new") });
    expect(state.result?.problems[0]?.message).toBe("new");
    state = reduceCheck(state, { type: "sent", ticket: 3 });
    expect(state.result?.problems[0]?.message).toBe("new");
    state = reduceCheck(state, { type: "failed", ticket: 2, message: "late" });
    expect(state.failure).toBeNull();
    state = reduceCheck(state, { type: "failed", ticket: 3, message: "offline" });
    expect(state.failure).toBe("offline");
    expect(state.result?.problems[0]?.message).toBe("new");
    state = reduceCheck(state, { type: "sent", ticket: 4 });
    state = reduceCheck(state, { type: "received", ticket: 4, result: result("again") });
    expect(state.failure).toBeNull();
    expect(state.result?.problems[0]?.message).toBe("again");
  });
});
