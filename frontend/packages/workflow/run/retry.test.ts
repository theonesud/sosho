import { describe, expect, it } from "vitest";
import { backoffMs, isPermanentStatus } from "./retry";

describe("stream retry decision", () => {
  it("doubles the delay up to a cap and stops on permanent statuses", () => {
    expect([0, 1, 2, 3].map(backoffMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffMs(50)).toBe(30000);
    expect([404, 410, 400, 403].every(isPermanentStatus)).toBe(true);
    expect([408, 429, 500, 502, 503, 200].some(isPermanentStatus)).toBe(false);
  });
});
