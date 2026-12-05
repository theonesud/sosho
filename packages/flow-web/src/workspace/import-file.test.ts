import { describe, expect, it } from "vitest";
import { endNode, flow, startNode } from "../test-support";
import { exportText, nameFromFile, parseImport } from "./import-file";

const workflow = flow([startNode("s", []), endNode("e", [])]);

describe("import file", () => {
  it("reads a bare workflow and the saved version record", () => {
    expect(parseImport(exportText(workflow))).toEqual(workflow);
    const record = {
      workflow_id: "demo",
      version: 2,
      workflow,
      created_at: "2026-12-04T10:00:00Z",
    };
    expect(parseImport(JSON.stringify(record))).toEqual(workflow);
  });

  it("says what is wrong with a file that is not a workflow", () => {
    expect(() => parseImport("{")).toThrow("The file is not valid JSON.");
    expect(() => parseImport(JSON.stringify({ id: "x", nodes: 3 }))).toThrow(
      "The file is not a workflow at nodes.",
    );
  });

  it("names the new workflow from the file name", () => {
    expect(nameFromFile("My flow.json")).toBe("My flow");
    expect(nameFromFile(".json")).toBe("Imported workflow");
  });
});
