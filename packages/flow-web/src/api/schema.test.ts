import { describe, expect, it } from "vitest";
import {
  codeParseSchema,
  errorEnvelopeSchema,
  libraryItemSchema,
  saveResponseSchema,
  versionRecordSchema,
} from "./schema";

const WIRE = { from_node: "a", from_port: "x", to_node: "b", to_port: "y" };

describe("api schemas", () => {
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
    expect(node?.type === "start" && node.settings.inputs[0]?.required).toBe(true);
    expect(node?.type === "start" && node.settings.method).toEqual({
      kind: "schedule",
      cron: "0 9 * * *",
      values: {},
    });
    expect(record.workflow.wires).toEqual([WIRE]);
  });

  it("reads a save response with problems, derived ports, and updates", () => {
    const response = saveResponseSchema.parse({
      workflow_id: "demo",
      version: 2,
      created_at: "2026-12-04T00:00:00Z",
      problems: [{ code: "type_mismatch", message: "bad", node: null, port: null, wire: WIRE }],
      derived: {
        a: {
          inputs: [],
          outputs: [{ name: "x", type: { kind: "text" }, required: true, default: null }],
        },
      },
      updates: { w: { workflow_id: "sub", version: 1, latest_version: 2, update_available: true } },
    });
    expect(response.problems[0]?.wire).toEqual(WIRE);
    expect(response.updates["w"]?.update_available).toBe(true);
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
});
