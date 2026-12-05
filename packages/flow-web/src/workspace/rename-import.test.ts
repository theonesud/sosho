import { describe, expect, it } from "vitest";
import { endNode, flow, startNode } from "../test-support";
import { exportText, nameFromFile, parseImport } from "./import-file";
import { decideRename, renameOutcome } from "./inline-rename";

const workflow = flow([startNode("s", []), endNode("e", [])]);

describe("J11 workspace rename and import", () => {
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

  it("imports a bare workflow or a version record, names it from the file, and explains a bad file", () => {
    expect(parseImport(exportText(workflow))).toEqual(workflow);
    const record = {
      workflow_id: "demo",
      version: 2,
      workflow,
      created_at: "2026-12-04T10:00:00Z",
    };
    expect(parseImport(JSON.stringify(record))).toEqual(workflow);
    expect(() => parseImport("{")).toThrow("The file is not valid JSON.");
    expect(() => parseImport(JSON.stringify({ id: "x", nodes: 3 }))).toThrow(
      "The file is not a workflow at nodes.",
    );
    expect(nameFromFile("My flow.json")).toBe("My flow");
    expect(nameFromFile(".json")).toBe("Imported workflow");
  });
});
