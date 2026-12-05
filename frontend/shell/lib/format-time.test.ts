import { describe, expect, it } from "vitest";
import { formatTimestamp } from "./format-time";

const afternoon = Date.UTC(2026, 5, 12, 16, 30, 45);
const morning = Date.UTC(2026, 10, 3, 4, 3, 9);

describe("format time", () => {
  it("writes timestamps as short local text, accepts ISO strings, and refuses bad input", () => {
    expect(formatTimestamp(afternoon, "UTC")).toBe("4:30pm 12 Jun");
    expect(formatTimestamp(morning, "UTC")).toBe("4:03am 3 Nov");
    expect(formatTimestamp(Date.UTC(2026, 0, 1, 0, 5), "UTC")).toBe("12:05am 1 Jan");
    expect(formatTimestamp(Date.UTC(2026, 0, 1, 12, 0), "UTC")).toBe("12:00pm 1 Jan");
    expect(formatTimestamp("2026-06-12T16:30:00Z", "Asia/Tokyo")).toBe("1:30am 13 Jun");
    expect(formatTimestamp(afternoon, "UTC", true)).toBe("4:30pm 12 Jun UTC");
    expect(formatTimestamp(null)).toBe("-");
    expect(formatTimestamp("not a date")).toBe("-");
    expect(() => formatTimestamp(afternoon, "Bad/Zone")).toThrow();
  });
});
