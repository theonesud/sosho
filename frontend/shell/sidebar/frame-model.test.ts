import { describe, expect, it } from "vitest";
import type { CommandView } from "../commands/command";
import type { ShellPackage } from "../package";
import { sectionOfRoute, settingRows } from "./frame-model";

const stub = (id: string, kind: string): ShellPackage => ({
  id,
  section: { id, label: id, icon: "workflow" },
  tabs: [],
  screens: [{ id, matches: (route) => route.kind === kind, Screen: () => null }],
  routes: { home: { kind }, homeLabel: id, parse: () => null, format: () => null },
});

const view = (id: string, label: string, keys: readonly string[]): CommandView => ({
  id,
  label,
  keys,
  section: "global",
  runner: null,
});

describe("shell frame model", () => {
  it("finds the section whose screen matches the route", () => {
    const packages = [stub("workflow", "home"), stub("atlas", "atlas")];
    expect(sectionOfRoute(packages, { kind: "atlas" })?.id).toBe("atlas");
    expect(sectionOfRoute(packages, { kind: "home" })?.id).toBe("workflow");
    expect(sectionOfRoute(packages, { kind: "other" })).toBeNull();
  });

  it("lists each command with keys once", () => {
    const rows = settingRows([
      view("a", "Tidy layout", ["t"]),
      view("b", "Tidy layout", ["t"]),
      view("c", "Info only", []),
      view("d", "Undo", ["mod+z"]),
    ]);
    expect(rows).toEqual([
      { action: "Tidy layout", keys: ["t"] },
      { action: "Undo", keys: ["mod+z"] },
    ]);
  });
});
