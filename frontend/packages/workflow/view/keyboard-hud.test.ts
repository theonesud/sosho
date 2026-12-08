import { describe, expect, it } from "vitest";
import { clipboardAllowed, isSaveKey, resolveShortcut } from "../parts/shortcuts";
import { type HudState, hudHistory } from "./hud-tools";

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
    expect(resolveShortcut(press("t"), form)).toBeNull();
    expect(resolveShortcut(press("t"), open)).toBe("tidy");
    expect(resolveShortcut(press("t"), locked)).toBeNull();
    expect(resolveShortcut(press("t", { ctrlKey: true }), open)).toBeNull();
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

  it("shows both history buttons while editing and disables the one with no step", () => {
    expect(hudHistory(idle)).toEqual({ show: true, undoDisabled: true, redoDisabled: true });
    expect(hudHistory({ ...idle, canUndo: true })).toEqual({
      show: true,
      undoDisabled: false,
      redoDisabled: true,
    });
    expect(hudHistory({ ...idle, canRedo: true })).toMatchObject({ redoDisabled: false });
  });

  it("hides the history buttons in run mode and on a read-only view", () => {
    const busy = { ...idle, canUndo: true, canRedo: true };
    expect(hudHistory({ ...busy, runMode: true }).show).toBe(false);
    expect(hudHistory({ ...busy, editable: false }).show).toBe(false);
  });

  it("takes Ctrl+S and Cmd+S as save, and nothing else", () => {
    expect(isSaveKey(press("s", { ctrlKey: true }))).toBe(true);
    expect(isSaveKey(press("S", { metaKey: true }))).toBe(true);
    expect(isSaveKey(press("s"))).toBe(false);
    expect(isSaveKey(press("s", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSaveKey(press("s", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isSaveKey(press("a", { ctrlKey: true }))).toBe(false);
  });
});
