import { describe, expect, it } from "vitest";
import { formatTimestamp } from "./format-time";
import { createGuard, handleLocationChange, unloadBlocked } from "./nav/guard";
import { formatRoute, parseRoute, screenOf } from "./route";

const afternoon = Date.UTC(2026, 5, 12, 16, 30, 45);
const morning = Date.UTC(2026, 10, 3, 4, 3, 9);

describe("J9 workspace routes, guard, and time", () => {
  it("parses known paths and the run query, and formats routes so that parse inverts format", () => {
    expect(parseRoute("/", "")).toEqual({ kind: "home", runId: null });
    expect(parseRoute("/", "?run=r1")).toEqual({ kind: "home", runId: "r1" });
    expect(parseRoute("/w/a-b/", "?run=r%201")).toEqual({
      kind: "workflow",
      id: "a-b",
      version: null,
      runId: "r 1",
      node: null,
    });
    expect(parseRoute("/w/a", "?v=3&run=r1")).toEqual({
      kind: "workflow",
      id: "a",
      version: 3,
      runId: "r1",
      node: null,
    });
    expect(parseRoute("/w/a", "?v=0")).toMatchObject({ version: null });
    expect(parseRoute("/w/a", "?v=x")).toMatchObject({ version: null });
    expect(parseRoute("/w/x/y", "")).toEqual({ kind: "not-found" });
    expect(parseRoute("/workflows", "")).toEqual({ kind: "not-found" });

    const split = (url: string) => {
      const [path = "", query = ""] = url.split("?");
      return parseRoute(path, query ? `?${query}` : "");
    };
    const both = { kind: "workflow", id: "a b", version: 2, runId: "r/1", node: null } as const;
    expect(formatRoute(both)).toBe("/w/a%20b?v=2&run=r%2F1");
    expect(split(formatRoute(both))).toEqual(both);
    const latest = { kind: "workflow", id: "a", version: null, runId: null, node: null } as const;
    expect(formatRoute(latest)).toBe("/w/a");
    expect(formatRoute({ ...latest, version: 4 })).toBe("/w/a?v=4");

    expect(screenOf(parseRoute("/nope", ""))).toBe("not-found");
    expect(screenOf(parseRoute("/w/a/b", ""))).toBe("not-found");
    expect(screenOf(parseRoute("/", ""))).toBe("workspace");
    expect(screenOf(parseRoute("/w/a", ""))).toBe("workspace");
  });

  it("lets a clean editor move at once and holds a move while dirty, then stays or discards", () => {
    const guard = createGuard();
    const move = { url: "/w/b", replace: false };
    expect(guard.attempt(move)).toBe("go");
    expect(guard.held()).toBeNull();
    guard.setDirty(true);
    expect(guard.attempt(move)).toBe("held");
    expect(guard.held()).toEqual(move);
    guard.stay();
    expect(guard.held()).toBeNull();
    expect(guard.isDirty()).toBe(true);
    guard.attempt(move);
    expect(guard.discard()).toEqual(move);
    expect(guard.held()).toBeNull();
    expect(guard.isDirty()).toBe(false);
    expect(guard.discard()).toBeNull();
  });

  it("restores the editor address on a back button, applies the new one after Discard, and blocks a tab close only when dirty", () => {
    const guard = createGuard();
    expect(handleLocationChange(guard, "/w/a", "/")).toEqual({
      kind: "apply",
      move: { url: "/", replace: true },
    });
    expect(handleLocationChange(guard, "/", "/")).toEqual({ kind: "ignore" });
    expect(unloadBlocked(guard)).toBe(false);
    guard.setDirty(true);
    expect(unloadBlocked(guard)).toBe(true);
    expect(handleLocationChange(guard, "/w/a", "/")).toEqual({ kind: "restore", url: "/w/a" });
    expect(guard.held()).toEqual({ url: "/", replace: true });
    expect(guard.discard()).toEqual({ url: "/", replace: true });
    expect(unloadBlocked(guard)).toBe(false);
  });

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
