import { describe, expect, it } from "vitest";
import {
  checkResultSchema,
  codeParseSchema,
  errorEnvelopeSchema,
  libraryItemSchema,
  saveResponseSchema,
  versionRecordSchema,
} from "../model/schema/workflow";

const WIRE = { from_node: "a", from_port: "x", to_node: "b", to_port: "y" };

describe("J12 platform contract", () => {
  it("fills the backend defaults and keeps nested types", () => {
    const record = versionRecordSchema.parse({
      workflow_id: "demo",
      version: 3,
      created_at: "2026-12-04T00:00:00Z",
      workflow: {
        id: "demo",
        nodes: [
          {
            id: "s",
            type: "start",
            settings: {
              inputs: [
                {
                  name: "who",
                  type: {
                    kind: "object",
                    fields: [
                      {
                        name: "n",
                        type: { kind: "list", item: { kind: "choice", options: ["a"] } },
                      },
                    ],
                  },
                },
              ],
              method: { kind: "schedule", cron: "0 9 * * *" },
            },
          },
        ],
        wires: [WIRE],
      },
    });
    const node = record.workflow.nodes[0];
    expect(node?.type === "start" && node.settings.inputs[0]?.default).toBeNull();
    expect(node && "inputs" in node).toBe(false);
    expect(node?.type === "start" && node.settings.method).toEqual({
      kind: "schedule",
      every: "day",
      at: "09:00",
      minute: 0,
      weekday: 1,
      cron: "0 9 * * *",
      timezone: "UTC",
    });
    expect(record.workflow.wires).toEqual([WIRE]);
  });

  it("reads the catalog, the code parse, and the error envelope", () => {
    const item = libraryItemSchema.parse({
      id: "make_list",
      description: "d",
      settings_schema: { $defs: {}, properties: { count: { type: "integer", minimum: 1 } } },
      example_settings: { count: 2 },
      example_inputs: [],
      example_outputs: [],
    });
    expect(item.example_settings).toEqual({ count: 2 });
    expect(
      codeParseSchema.parse({
        function: null,
        inputs: [],
        outputs: [],
        object_result: false,
        problems: ["x"],
      }).problems,
    ).toEqual(["x"]);
    const envelope = errorEnvelopeSchema.parse({
      error: { code: "version_conflict", message: "m", current_version: 4 },
    });
    expect(envelope.error.current_version).toBe(4);
  });

  it("refuses data that has the wrong shape", () => {
    expect(saveResponseSchema.safeParse({ workflow_id: "demo", version: "2" }).success).toBe(false);
    expect(errorEnvelopeSchema.safeParse({ detail: "x" }).success).toBe(false);
    expect(
      versionRecordSchema.safeParse({
        workflow_id: "d",
        version: 1,
        created_at: "t",
        workflow: { id: "d", nodes: [{ id: "n", type: "teleport", settings: {} }] },
      }).success,
    ).toBe(false);
  });

  it("reads a check result with structured problems and derived ports", () => {
    const result = checkResultSchema.parse({
      problems: [
        {
          code: "missing_input",
          message: "m",
          node: "a",
          port: "topic",
          field: ["fixed", "topic"],
          severity: "missing",
        },
        { code: "start_count", message: "one Start" },
      ],
      derived: {
        a: { inputs: [{ name: "topic", type: { kind: "text" }, default: null }], outputs: [] },
      },
    });
    expect(result.problems[0]).toMatchObject({ field: ["fixed", "topic"], severity: "missing" });
    expect(result.problems[1]).toMatchObject({ field: null, severity: "error", wire: null });
    expect(result.derived.a?.inputs[0]?.name).toBe("topic");
    expect(result.updates).toEqual({});
  });
});
