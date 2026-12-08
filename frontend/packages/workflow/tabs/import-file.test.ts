import { describe, expect, it } from "vitest";
import { endNode, makeWorkflow, plain, startNode } from "../model/test-support";
import { exportText, nameFromFile, parseImport } from "./import-file";

const workflow = plain(makeWorkflow([startNode("s", []), endNode("e", [])]));

describe("J11 workspace import", () => {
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
