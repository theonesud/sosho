import { describe, expect, it } from "vitest";
import { contextEntries, resolveTarget, selectionForTarget } from "./context-menu";

const idle = { canPaste: false, canDelete: false, selectedCount: 0, nodeCount: 3, canTidy: false };

function enabled(entries: ReturnType<typeof contextEntries>): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const entry of entries) {
    if (entry.kind === "command") result[entry.command] = !entry.disabled;
  }
  return result;
}

describe("canvas context menu", () => {
  it("lists the items for each target and greys out the ones that cannot run", () => {
    const canvas = contextEntries({ kind: "canvas" }, idle);
    expect(canvas.map((entry) => entry.kind)).toEqual([
      "command",
      "new-node",
      "separator",
      "command",
      "command",
    ]);
    expect(enabled(canvas)).toEqual({ paste: false, "select-all": true, tidy: false });
    expect(enabled(contextEntries({ kind: "canvas" }, { ...idle, canTidy: true })).tidy).toBe(true);
    expect(enabled(contextEntries({ kind: "canvas" }, { ...idle, canPaste: true })).paste).toBe(
      true,
    );
    expect(enabled(contextEntries({ kind: "canvas" }, { ...idle, selectedCount: 3 }))).toEqual({
      paste: false,
      "select-all": false,
      tidy: false,
    });
    expect(
      enabled(contextEntries({ kind: "canvas" }, { ...idle, nodeCount: 0 }))["select-all"],
    ).toBe(false);

    const one = { ...idle, selectedCount: 1, canDelete: true, canPaste: true };
    const node = contextEntries({ kind: "node", id: "a" }, one);
    expect(enabled(node)).toEqual({ copy: true, paste: true, duplicate: true, delete: true });
    expect(enabled(contextEntries({ kind: "node", id: "a" }, idle))).toEqual({
      copy: false,
      paste: false,
      duplicate: false,
      delete: false,
    });
    const shortcuts = node.flatMap((entry) => (entry.kind === "command" ? [entry.shortcut] : []));
    expect(shortcuts).toEqual(["mod+c", "mod+v", "mod+d", "delete"]);

    const wire = contextEntries({ kind: "wire", id: "w" }, { ...idle, canDelete: true });
    expect(enabled(wire)).toEqual({ "delete-wire": true });
  });

  it("selects the target before the menu opens", () => {
    const node = { kind: "node", id: "a" } as const;
    expect(selectionForTarget(node, { kind: "none" })).toEqual({ kind: "node", id: "a" });
    expect(selectionForTarget(node, { kind: "node", id: "b" })).toEqual({ kind: "node", id: "a" });
    expect(selectionForTarget(node, { kind: "node", id: "a" })).toBeNull();
    expect(selectionForTarget(node, { kind: "nodes", ids: ["a", "b"] })).toBeNull();
    expect(selectionForTarget({ kind: "wire", id: "w" }, { kind: "none" })).toEqual({
      kind: "wire",
      id: "w",
    });
    expect(selectionForTarget({ kind: "wire", id: "w" }, { kind: "wire", id: "w" })).toBeNull();
    expect(selectionForTarget({ kind: "canvas" }, { kind: "node", id: "a" })).toBeNull();
    expect(resolveTarget(node, new Set(["a"]))).toEqual(node);
    expect(resolveTarget(node, new Set(["b"]))).toEqual({ kind: "canvas" });
    expect(resolveTarget({ kind: "wire", id: "w" }, new Set())).toEqual({ kind: "wire", id: "w" });
  });
});
