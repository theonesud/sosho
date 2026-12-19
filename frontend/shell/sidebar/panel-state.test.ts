import { describe, expect, it } from "vitest";
import { PIN_KEY, readPinned, writePinned } from "../lib/storage";
import {
  canvasClick,
  escapes,
  type KeyPress,
  panelKey,
  sectionClick,
  setPinned,
  togglePanel,
} from "./panel-state";

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("side panel state", () => {
  it("opens another section and toggles the panel for the open section", () => {
    const hidden = { open: false, pinned: false };
    const other = sectionClick(hidden, "workflow", "atlas");
    expect(other).toEqual({ state: { open: true, pinned: false }, go: true });
    const same = sectionClick(other.state, "atlas", "atlas");
    expect(same).toEqual({ state: { open: false, pinned: false }, go: false });
    expect(sectionClick(same.state, "atlas", "atlas").state.open).toBe(true);
  });

  it("hides on a canvas click unless the panel is pinned", () => {
    expect(canvasClick({ open: true, pinned: false }).open).toBe(false);
    expect(canvasClick({ open: true, pinned: true }).open).toBe(true);
    expect(canvasClick({ open: false, pinned: false }).open).toBe(false);
  });

  it("opens the panel when it gets pinned and offers Escape only when unpinned", () => {
    const pinned = setPinned({ open: false, pinned: false }, true);
    expect(pinned).toEqual({ open: true, pinned: true });
    expect(escapes(pinned)).toBe(false);
    expect(escapes({ open: true, pinned: false })).toBe(true);
    expect(escapes(togglePanel({ open: true, pinned: false }))).toBe(false);
  });

  it("maps Mod+number to a section and Mod+backslash to the panel toggle", () => {
    expect(panelKey(press("1"), 2)).toEqual({ kind: "section", index: 0 });
    expect(panelKey(press("2", { ctrlKey: false, metaKey: true }), 2)).toEqual({
      kind: "section",
      index: 1,
    });
    expect(panelKey(press("3"), 2)).toBeNull();
    expect(panelKey(press("\\"), 2)).toEqual({ kind: "toggle" });
    expect(panelKey(press("1", { ctrlKey: false }), 2)).toBeNull();
    expect(panelKey(press("1", { shiftKey: true }), 2)).toBeNull();
  });

  it("remembers the pin in storage and reads false without storage", () => {
    expect(readPinned(null)).toBe(false);
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    writePinned(true, storage);
    expect(store.get(PIN_KEY)).toBe("1");
    expect(readPinned(storage)).toBe(true);
    writePinned(false, storage);
    expect(readPinned(storage)).toBe(false);
  });
});
