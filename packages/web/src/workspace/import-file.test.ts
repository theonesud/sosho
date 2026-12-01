import { describe, expect, it } from "vitest";
import { parseImport } from "./import-file";

const draft = { name: "demo", nodes: [{ id: "t", kind: "trigger" }], edges: [], entry: "t" };

describe("workflow import", () => {
  it("accepts a draft without id and version", () => {
    expect(parseImport(JSON.stringify(draft)).name).toBe("demo");
  });

  it("points at the real problem of a draft", () => {
    const bad = { ...draft, nodes: [{ id: "w", kind: "wait" }] };
    expect(() => parseImport(JSON.stringify(bad))).toThrow(/at nodes\.0/);
  });

  it("points at the real problem of a versioned workflow", () => {
    const bad = { ...draft, id: "demo", version: 1, nodes: [{ id: "w", kind: "wait" }] };
    expect(() => parseImport(JSON.stringify(bad))).toThrow(/at nodes\.0/);
  });

  it("refuses text that is not JSON", () => {
    expect(() => parseImport("{")).toThrow("The file is not valid JSON.");
  });
});
