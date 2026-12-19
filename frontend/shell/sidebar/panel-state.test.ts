import { describe, expect, it } from "vitest";
import { PIN_KEY, readPinned, writePinned } from "../lib/storage";
import {
  canvasClick,
  escapes,
  hoverLeave,
  openPanel,
  type PanelState,
  sectionClick,
  setPinned,
  togglePanel,
} from "./panel-state";

const hidden: PanelState = { open: false, pinned: false, via: "click" };

describe("side panel state", () => {
  it("opens another section and keeps the current section panel open", () => {
    const other = sectionClick(hidden, "workflow", "atlas");
    expect(other).toEqual({ state: { open: true, pinned: false, via: "click" }, go: true });
    const same = sectionClick(other.state, "atlas", "atlas");
    expect(same).toEqual({ state: { open: true, pinned: false, via: "click" }, go: false });
    expect(sectionClick(hidden, "atlas", "atlas")).toEqual({
      state: { open: true, pinned: false, via: "click" },
      go: false,
    });
  });

  it("hides on a canvas click unless the panel is pinned", () => {
    expect(canvasClick({ ...hidden, open: true }).open).toBe(false);
    expect(canvasClick({ open: true, pinned: true, via: "click" }).open).toBe(true);
    expect(canvasClick(hidden).open).toBe(false);
  });

  it("opens the panel when it gets pinned and offers Escape only when unpinned", () => {
    const pinned = setPinned(hidden, true);
    expect(pinned).toEqual({ open: true, pinned: true, via: "click" });
    expect(escapes(pinned)).toBe(false);
    expect(escapes({ ...hidden, open: true })).toBe(true);
    expect(escapes(togglePanel({ ...hidden, open: true }))).toBe(false);
  });

  it("closes a hover-opened panel on leave and keeps a click-opened or pinned panel", () => {
    const hovered = openPanel(hidden, "hover");
    expect(hovered).toEqual({ open: true, pinned: false, via: "hover" });
    expect(openPanel(hovered, "hover")).toBe(hovered);
    expect(hoverLeave(hovered).open).toBe(false);

    const sticky = sectionClick(hovered, "atlas", "atlas").state;
    expect(sticky.via).toBe("click");
    expect(hoverLeave(sticky)).toBe(sticky);
    expect(hoverLeave(openPanel(sticky, "hover"))).toBe(sticky);

    const toggled = togglePanel(hidden);
    expect(toggled.via).toBe("click");
    expect(hoverLeave(toggled)).toBe(toggled);

    const pinned = setPinned(hovered, true);
    expect(hoverLeave(pinned)).toBe(pinned);
    expect(hoverLeave(hidden)).toBe(hidden);
    expect(canvasClick(hovered).open).toBe(false);
    expect(escapes(hovered)).toBe(true);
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
