import { describe, expect, it } from "vitest";
import { helpRows } from "./help-box";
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

describe("keyboard shortcut guards", () => {
  it("applies the text entry and form guards before every key", () => {
    const typing = { editable: true, typing: true, form: false };
    const form = { editable: true, typing: false, form: true };
    const locked = { editable: false, typing: false, form: false };
    expect(resolveShortcut(press("Escape"), typing)).toBeNull();
    expect(resolveShortcut(press("Escape"), form)).toBeNull();
    expect(resolveShortcut(press("z", { ctrlKey: true }), form)).toBeNull();
    expect(resolveShortcut(press("Delete"), form)).toBeNull();
    expect(resolveShortcut(press("Escape"), open)).toBe("escape");
    expect(resolveShortcut(press("Escape"), locked)).toBe("escape");
  });

  it("maps undo, redo, and delete when editing is allowed", () => {
    expect(resolveShortcut(press("z", { ctrlKey: true }), open)).toBe("undo");
    expect(resolveShortcut(press("Z", { ctrlKey: true, shiftKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("y", { metaKey: true }), open)).toBe("redo");
    expect(resolveShortcut(press("Delete"), open)).toBe("delete");
    expect(resolveShortcut(press("Backspace"), open)).toBe("delete");
    expect(resolveShortcut(press("a"), open)).toBeNull();
  });

  it("maps select all and duplicate with a modifier only", () => {
    expect(resolveShortcut(press("a", { ctrlKey: true }), open)).toBe("selectAll");
    expect(resolveShortcut(press("d", { metaKey: true }), open)).toBe("duplicate");
    expect(resolveShortcut(press("d"), open)).toBeNull();
    const locked = { editable: false, typing: false, form: false };
    expect(resolveShortcut(press("d", { ctrlKey: true }), locked)).toBeNull();
    expect(clipboardAllowed(open)).toBe(true);
    expect(clipboardAllowed(locked)).toBe(false);
  });
});

describe("shortcut rows and key labels", () => {
  it("lists only the actions that apply in run mode", () => {
    const run = helpRows(true).map((row) => row.action);
    expect(run).toContain("Pan");
    expect(run).not.toContain("Paste");
    expect(helpRows(false).length).toBeGreaterThan(run.length);
  });

  it("shows Cmd on macOS and Ctrl elsewhere", () => {
    expect(keyParts("mod+shift+z", true)).toEqual(["Cmd", "Shift", "Z"]);
    expect(keyParts("mod+shift+z", false)).toEqual(["Ctrl", "Shift", "Z"]);
    expect(keyParts("delete", true)).toEqual(["Del"]);
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
  });
});
