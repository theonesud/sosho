import { describe, expect, it } from "vitest";
import { z } from "zod";
import golden from "../../../../backend/packages/workflow/tests/golden/derive_cases.json";
import { derivePorts, placeholderNames, type Resolver } from "../model/derive/derive";
import {
  codeParseSchema,
  errorEnvelopeSchema,
  libraryItemSchema,
  nodeSchema,
  portSchema,
  saveResponseSchema,
  versionRecordSchema,
} from "../model/schema/workflow";

const WIRE = { from_node: "a", from_port: "x", to_node: "b", to_port: "y" };

const caseSchema = z.object({
  name: z.string(),
  node: nodeSchema,
  functions: z.record(
    z.string(),
    z.object({
      inputs: z.array(portSchema),
      outputs: z.array(portSchema),
      problems: z.array(z.string()).default([]),
    }),
  ),
  workflows: z.array(
    z.object({
      id: z.string(),
      version: z.number(),
      inputs: z.array(portSchema),
      outputs: z.array(portSchema),
    }),
  ),
  loose_conflicts: z.boolean().default(false),
  expect: z.union([
    z.object({ problem: z.object({ code: z.string(), message: z.string() }) }),
    z.object({
      inputs: z.array(portSchema),
      outputs: z.array(portSchema),
      conflicts: z.array(z.string()),
    }),
  ]),
});

const cases = z.object({ cases: z.array(caseSchema) }).parse(golden).cases;

type Case = z.infer<typeof caseSchema>;

function resolverOf(item: Case): Resolver {
  return {
    fn: (id) => {
      const sig = item.functions[id];
      if (!sig) return null;
      return {
        inputs: sig.inputs,
        outputs: sig.outputs,
        problems: sig.problems,
      };
    },
    workflow: (id, version) => {
      const sig = item.workflows.find((w) => w.id === id && w.version === version);
      return sig ? { inputs: sig.inputs, outputs: sig.outputs } : null;
    },
  };
}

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
    expect(node?.type === "start" && node.settings.inputs[0]?.required).toBe(true);
    expect(node?.type === "start" && node.settings.method).toEqual({
      kind: "schedule",
      cron: "0 9 * * *",
      values: {},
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

  it.each(cases.map((item) => [item.name, item] as const))(
    "keeps port derivation parity with backend.packages.workflow.derive: %s",
    (_name, item) => {
      const result = derivePorts(item.node, resolverOf(item));
      if ("problem" in item.expect) {
        expect(result).toEqual({ kind: "problem", ...item.expect.problem });
        return;
      }
      expect(result.kind).toBe("ok");
      if (result.kind !== "ok") return;
      expect(result.inputs).toEqual(item.expect.inputs);
      expect(result.outputs).toEqual(item.expect.outputs);
      if (item.loose_conflicts) expect(result.conflicts.length).toBeGreaterThan(0);
      else expect(result.conflicts).toEqual(item.expect.conflicts);
    },
  );

  it("reads each placeholder name once and ignores braces that are not names", () => {
    expect(placeholderNames("{a} {b} {a} {1x} {a b} {{c}}")).toEqual(["a", "b", "c"]);
  });
});
