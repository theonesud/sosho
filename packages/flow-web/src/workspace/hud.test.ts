import { describe, expect, it } from "vitest";
import { type HudState, hudVisibility } from "./hud";
import { runButtonView } from "./run-button";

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

describe("hud visibility", () => {
  it("shows only the select tool and select all on an idle graph", () => {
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
  });

  it("follows history, selection, and the clipboard buffer", () => {
    const v = hudVisibility({
      ...idle,
      canUndo: true,
      canPaste: true,
      hasSelection: true,
      selectedCount: 1,
    });
    expect(v).toMatchObject({ undo: true, redo: false, copy: true, paste: true, remove: true });
    expect(v.history && v.clipboard).toBe(true);
  });

  it("shows delete for a selected wire but not copy or duplicate", () => {
    const v = hudVisibility({ ...idle, hasSelection: true });
    expect(v).toMatchObject({ remove: true, copy: false, duplicate: false, clipboard: true });
  });

  it("hides select all when the graph is empty or fully selected", () => {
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
});

describe("run button view", () => {
  it("saves and runs when the edit is unsaved, else runs the saved version", () => {
    const base = { runMode: false, needsSave: false, blocked: null, starting: false };
    expect(runButtonView(base)).toMatchObject({ kind: "run", label: "Run", disabled: false });
    expect(runButtonView({ ...base, needsSave: true })).toMatchObject({
      label: "Save and run",
      tip: "Saves the current edit as a new version, then runs it.",
    });
  });

  it("is disabled with the reason, or while it starts, and offers Edit in run mode", () => {
    const base = { runMode: false, needsSave: false, blocked: null, starting: false };
    expect(runButtonView({ ...base, blocked: "No." })).toMatchObject({
      disabled: true,
      tip: "No.",
    });
    expect(runButtonView({ ...base, starting: true }).disabled).toBe(true);
    expect(runButtonView({ ...base, runMode: true })).toMatchObject({
      kind: "edit",
      label: "Edit",
    });
  });

  it("offers Cancel in run mode while the run is active, disabled while busy", () => {
    const base = { runMode: true, needsSave: false, blocked: null, starting: false };
    for (const status of ["running", "waiting"] as const) {
      expect(runButtonView({ ...base, status })).toMatchObject({
        kind: "cancel",
        label: "Cancel",
        disabled: false,
      });
    }
    expect(runButtonView({ ...base, status: "running", busy: true }).disabled).toBe(true);
    for (const status of ["succeeded", "failed", "cancelled", null] as const) {
      expect(runButtonView({ ...base, status }).kind).toBe("edit");
    }
  });
});
