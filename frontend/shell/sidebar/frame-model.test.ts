import { describe, expect, it } from "vitest";
import type { ShellPackage } from "../package";
import { SHELL_ROWS, sectionOfRoute, shortcutRows } from "./frame-model";

const stub = (id: string, kind: string, shortcuts: ShellPackage["shortcuts"]): ShellPackage => ({
  id,
  section: { id, label: id, icon: "workflow" },
  tabs: [],
  screens: [{ id, matches: (route) => route.kind === kind, Screen: () => null }],
  routes: { home: { kind }, homeLabel: id, parse: () => null, format: () => null },
  ...(shortcuts ? { shortcuts } : {}),
});

describe("shell frame model", () => {
  it("finds the section whose screen matches the route", () => {
    const packages = [stub("workflow", "home", undefined), stub("atlas", "atlas", undefined)];
    expect(sectionOfRoute(packages, { kind: "atlas" })?.id).toBe("atlas");
    expect(sectionOfRoute(packages, { kind: "home" })?.id).toBe("workflow");
    expect(sectionOfRoute(packages, { kind: "other" })).toBeNull();
  });

  it("lists shell shortcuts first and one row for each action", () => {
    const packages = [
      stub("workflow", "home", [{ action: "Zoom in", keys: ["mod+="] }]),
      stub("atlas", "atlas", [
        { action: "Zoom in", keys: ["mod+="] },
        { action: "Tidy", keys: ["t"] },
      ]),
    ];
    const rows = shortcutRows(packages);
    expect(rows.slice(0, SHELL_ROWS.length)).toEqual(SHELL_ROWS);
    expect(rows.map((row) => row.action).filter((action) => action === "Zoom in")).toHaveLength(1);
    expect(rows.at(-1)?.action).toBe("Tidy");
  });
});
