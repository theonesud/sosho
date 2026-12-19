import { describe, expect, it } from "vitest";
import { createSettingsStore } from "./settings-state";

describe("settings state", () => {
  it("opens at a page, keeps the page after close, and tells its listeners", () => {
    const store = createSettingsStore();
    let calls = 0;
    const off = store.subscribe(() => {
      calls += 1;
    });
    expect(store.snapshot()).toEqual({ open: false, page: "general" });
    store.openAt("repositories");
    expect(store.snapshot()).toEqual({ open: true, page: "repositories" });
    store.setOpen(false);
    store.openAt();
    expect(store.snapshot()).toEqual({ open: true, page: "repositories" });
    store.setPage("general");
    expect(store.snapshot().page).toBe("general");
    off();
    store.setOpen(false);
    expect(calls).toBe(4);
  });
});
