import { describe, expect, it } from "vitest";
import { createGuard, handleLocationChange, unloadBlocked } from "./nav-guard";

describe("navigation guard", () => {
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
});
