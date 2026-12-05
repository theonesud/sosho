import { describe, expect, it } from "vitest";
import { type HudState, hudVisibility } from "../workspace/hud";
import { anchorView } from "./camera";
import { clipboardAllowed, isMacPlatform, keyParts, resolveShortcut } from "./shortcuts";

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

const idle: HudState = {
  runMode: false,
  editable: true,
  canUndo: false,
  canRedo: false,
  canPaste: false,
  hasSelection: false,
  selectedCount: 0,
  nodeCount: 3,
};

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

  it("shows HUD icons as the graph, the history, and the selection change", () => {
    expect(hudVisibility(idle)).toEqual({
      undo: false,
      redo: false,
      copy: false,
      paste: false,
      duplicate: false,
      remove: false,
      selectAll: true,
      boxTool: true,
      history: false,
      clipboard: false,
      selection: true,
    });
    const node = hudVisibility({
      ...idle,
      canUndo: true,
      canPaste: true,
      hasSelection: true,
      selectedCount: 1,
    });
    expect(node).toMatchObject({ undo: true, redo: false, copy: true, paste: true, remove: true });
    expect(node.history && node.clipboard).toBe(true);
    const wire = hudVisibility({ ...idle, hasSelection: true, selectedCount: 0 });
    expect(wire).toMatchObject({ remove: true, copy: false, duplicate: false, clipboard: true });
    expect(hudVisibility({ ...idle, nodeCount: 0 }).selectAll).toBe(false);
    expect(hudVisibility({ ...idle, selectedCount: 3, hasSelection: true }).selectAll).toBe(false);
  });

  it("hides every edit icon in run mode and on a read-only view", () => {
    const busy = {
      ...idle,
      canUndo: true,
      canRedo: true,
      canPaste: true,
      hasSelection: true,
      selectedCount: 1,
    };
    for (const state of [
      { ...busy, runMode: true },
      { ...busy, editable: false },
    ]) {
      expect(Object.values(hudVisibility(state)).every((on) => !on)).toBe(true);
    }
  });

  it("keeps the toggled node at its screen position when the camera anchors", () => {
    const view = { x: 100, y: 50, k: 0.5 };
    const before = { x: 200, y: 100, width: 800, height: 400 };
    const after = { x: 320, y: 140, width: 248, height: 120 };
    const next = anchorView(view, before, after);
    const screen = (v: typeof view, r: typeof before) => [v.x + r.x * v.k, v.y + r.y * v.k];
    expect(screen(next, after)).toEqual(screen(view, before));
    expect(next.k).toBe(view.k);
  });

  it("shows Cmd on macOS and Ctrl elsewhere", () => {
    expect(keyParts("mod+shift+z", true)).toEqual(["Cmd", "Shift", "Z"]);
    expect(keyParts("mod+shift+z", false)).toEqual(["Ctrl", "Shift", "Z"]);
    expect(keyParts("delete", true)).toEqual(["Del"]);
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
  });
});
