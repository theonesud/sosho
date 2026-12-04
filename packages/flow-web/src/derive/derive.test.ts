import { describe, expect, it } from "vitest";
import { z } from "zod";
import golden from "../../../flow/tests/golden/derive_cases.json";
import { jsonValue } from "../api/json";
import { nodeSchema, portSchema } from "../api/schema";
import { derivePorts, placeholderNames, type Resolver } from "./derive";

const caseSchema = z.object({
  name: z.string(),
  node: nodeSchema,
  functions: z.record(
    z.string(),
    z.object({
      inputs: z.array(portSchema),
      outputs: z.array(portSchema),
      problems: z.array(z.string()).default([]),
      template_settings: z.array(z.string()).default([]),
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
        templateSettings: sig.template_settings,
      };
    },
    workflow: (id, version) => {
      const sig = item.workflows.find((w) => w.id === id && w.version === version);
      return sig ? { inputs: sig.inputs, outputs: sig.outputs } : null;
    },
  };
}

describe("port derivation parity with sosho_flow.derive", () => {
  it.each(cases.map((item) => [item.name, item] as const))("%s", (_name, item) => {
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
  });

  it("reads each name once and ignores braces that are not names", () => {
    expect(placeholderNames("{a} {b} {a} {1x} {a b} {{c}}")).toEqual(["a", "b", "c"]);
    expect(jsonValue.parse({ ok: [1, "x"] })).toEqual({ ok: [1, "x"] });
  });
});
