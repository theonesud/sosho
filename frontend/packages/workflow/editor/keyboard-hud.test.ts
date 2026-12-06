import { describe, expect, it } from "vitest";
import { type HudState, hudVisibility } from "../parts/hud-tools";
import { clipboardAllowed, resolveShortcut } from "../parts/shortcuts";

const press = (name: string, extra: Partial<Record<string, boolean>> = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...extra,
});
const open = { editable: true, typing: false, form: false };
const locked = { editable: false, typing: false, form: false };

const idle: HudState = { runMode: false, editable: true, canUndo: false, canRedo: false };

describe("J3 editor keyboard and HUD", () => {
  it("applies the text entry and form guards before every key", () => {
    const typing = { editable: true, typing: true, form: false };
    const form = { editable: true, typing: false, form: true };
    expect(resolveShortcut(press("Escape"), typing)).toBeNull();
    expect(resolveShortcut(press("Escape"), form)).toBeNull();
    expect(resolveShortcut(press("z", { ctrlKey: true }), form)).toBeNull();
    expect(resolveShortcut(press("Delete"), form)).toBeNull();
    expect(resolveShortcut(press("Escape"), open)).toBe("escape");
    expect(resolveShortcut(press("Escape"), locked)).toBe("escape");
  });

  it("maps undo, redo, delete, select all, and duplicate when editing is allowed", () => {
    expect(resolveShortcut(press("z", { ctrlKey: true }), open)).toBe("undo");
    expect(resolveShortcut(press("Z", { ctrlKey: true, shiftKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("y", { metaKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("Delete"), open)).toBe("delete");
    expect(resolveShortcut(press("Backspace"), open)).toBe("delete");
    expect(resolveShortcut(press("a"), open)).toBeNull();
    expect(resolveShortcut(press("a", { ctrlKey: true }), open)).toBe("selectAll");
    expect(resolveShortcut(press("d", { metaKey: true }), open)).toBe("duplicate");
    expect(resolveShortcut(press("d"), open)).toBeNull();
    expect(resolveShortcut(press("d", { ctrlKey: true }), locked)).toBeNull();
    expect(clipboardAllowed(open)).toBe(true);
    expect(clipboardAllowed(locked)).toBe(false);
  });

  it("shows the history icons only when a step exists", () => {
    expect(hudVisibility(idle)).toEqual({ undo: false, redo: false, history: false });
    expect(hudVisibility({ ...idle, canUndo: true })).toEqual({
      undo: true,
      redo: false,
      history: true,
    });
    expect(hudVisibility({ ...idle, canRedo: true })).toMatchObject({ redo: true, history: true });
  });

  it("hides every history icon in run mode and on a read-only view", () => {
    const busy = { ...idle, canUndo: true, canRedo: true };
    for (const state of [
      { ...busy, runMode: true },
      { ...busy, editable: false },
    ]) {
      expect(Object.values(hudVisibility(state)).every((on) => !on)).toBe(true);
    }
  });
});
