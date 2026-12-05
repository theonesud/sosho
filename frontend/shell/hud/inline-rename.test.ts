import { describe, expect, it } from "vitest";
import { decideRename, renameOutcome } from "./inline-rename";

describe("inline rename", () => {
  it("decides a rename: busy, cancel for an empty or unchanged name, or submit the trimmed name", () => {
    expect(decideRename("new", "old", true)).toEqual({ kind: "busy" });
    expect(decideRename("  ", "old", false)).toEqual({ kind: "cancel" });
    expect(decideRename(" old ", "old", false)).toEqual({ kind: "cancel" });
    expect(decideRename(" new ", "old", false)).toEqual({ kind: "submit", name: "new" });
  });

  it("turns the reply of the rename call into saved or the failure text", () => {
    expect(renameOutcome(null)).toEqual({ kind: "saved" });
    expect(renameOutcome("name taken")).toEqual({ kind: "failed", message: "name taken" });
  });
});
