import { describe, expect, it, vi } from "vitest";
import { createGuard, handleHashChange, unloadBlocked } from "./guard";

describe("navigation guard", () => {
  it("runs the move at once when the editor is clean", () => {
    const guard = createGuard();
    const go = vi.fn();
    expect(guard.attempt(go)).toBe(true);
    expect(go).toHaveBeenCalledTimes(1);
    expect(guard.held()).toBeNull();
  });

  it("holds the move while dirty, then discards or stays", () => {
    const guard = createGuard();
    const seen = vi.fn();
    guard.subscribe(seen);
    guard.setDirty(true);
    const go = vi.fn();
    expect(guard.attempt(go)).toBe(false);
    expect(go).not.toHaveBeenCalled();
    expect(guard.held()).toBe(go);
    guard.stay();
    expect(guard.held()).toBeNull();
    expect(guard.isDirty()).toBe(true);
    guard.attempt(go);
    guard.discard();
    expect(go).toHaveBeenCalledTimes(1);
    expect(guard.isDirty()).toBe(false);
    expect(seen).toHaveBeenCalledTimes(4);
  });

  it("restores the hash of the editor on a back button and applies it after Discard", () => {
    const guard = createGuard();
    guard.setDirty(true);
    const io = { restore: vi.fn(), apply: vi.fn() };
    handleHashChange(guard, "#/w/a", "#/", io);
    expect(io.restore).toHaveBeenCalledWith("#/w/a");
    expect(io.apply).not.toHaveBeenCalled();
    guard.discard();
    expect(io.apply).toHaveBeenCalledWith("#/");
  });

  it("applies a hash change at once when clean or when the hash is the same", () => {
    const guard = createGuard();
    const io = { restore: vi.fn(), apply: vi.fn() };
    handleHashChange(guard, "#/w/a", "#/", io);
    expect(io.apply).toHaveBeenCalledWith("#/");
    handleHashChange(guard, "#/", "#/", io);
    expect(io.apply).toHaveBeenCalledTimes(1);
    expect(io.restore).not.toHaveBeenCalled();
  });

  it("blocks a tab close only with unsaved edits", () => {
    const guard = createGuard();
    const event = { preventDefault: vi.fn() };
    expect(unloadBlocked(guard, event)).toBe(false);
    guard.setDirty(true);
    expect(unloadBlocked(guard, event)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });
});
