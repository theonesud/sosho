import { describe, expect, it } from "vitest";
import { runButtonView } from "./run-button";

const edit = { runMode: false, needsSave: false, blocked: null, starting: false };
const watching = { runMode: true, needsSave: false, blocked: null, starting: false };

describe("J6 run buttons", () => {
  it("saves and runs an unsaved edit, else runs the saved version", () => {
    expect(runButtonView(edit)).toMatchObject({ kind: "run", label: "Run", disabled: false });
    expect(runButtonView({ ...edit, needsSave: true })).toMatchObject({
      label: "Save and run",
      tip: "Saves the current edit as a new version, then runs it.",
    });
  });

  it("is disabled with the reason or while it starts, and offers Edit in run mode", () => {
    expect(runButtonView({ ...edit, blocked: "No." })).toMatchObject({
      disabled: true,
      tip: "No.",
    });
    expect(runButtonView({ ...edit, starting: true }).disabled).toBe(true);
    expect(runButtonView({ ...edit, runMode: true })).toMatchObject({
      kind: "edit",
      label: "Edit",
    });
  });

  it("offers Stop while the run is active, disabled while busy, and Edit when it ended", () => {
    for (const status of ["running", "waiting"] as const) {
      expect(runButtonView({ ...watching, status })).toMatchObject({
        kind: "cancel",
        label: "Stop",
        disabled: false,
      });
    }
    expect(runButtonView({ ...watching, status: "running", busy: true }).disabled).toBe(true);
    for (const status of ["succeeded", "failed", "cancelled", null] as const) {
      expect(runButtonView({ ...watching, status }).kind).toBe("edit");
    }
    expect(runButtonView({ ...watching, status: "cancelled", resume: true })).toMatchObject({
      kind: "resume",
      label: "Resume",
    });
    expect(runButtonView({ ...watching, status: "running", resume: true }).kind).toBe("cancel");
  });
});
