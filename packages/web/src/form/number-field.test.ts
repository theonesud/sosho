import { describe, expect, it } from "vitest";
import { isNode } from "../api/schema";
import { sameValue } from "../state/graph";
import { type Field, fieldsFromSchema, numberBounds, numberEdit, setKey } from "./field-model";
import { numberIssue } from "./field-rules";
import { nodeFromSchema, seedValue } from "./field-seed";

function only(properties: Record<string, unknown>, required: string[]): Field {
  const fields = fieldsFromSchema({
    type: "object",
    properties: JSON.parse(JSON.stringify(properties)),
    required,
  });
  const first = fields[0];
  if (first === undefined) throw new Error("missing field");
  return first;
}

describe("number fields", () => {
  it("keeps an exclusive minimum out of the allowed range", () => {
    const field = only({ timeout_seconds: { type: "integer", exclusiveMinimum: 0 } }, [
      "timeout_seconds",
    ]);
    expect(numberBounds(field).min).toBe(1);
    expect(seedValue(field)).toBeUndefined();
  });

  it("keeps an inclusive minimum as written", () => {
    const field = only({ n: { type: "integer", minimum: 0 } }, ["n"]);
    expect(numberBounds(field).min).toBe(0);
    expect(seedValue(field)).toBeUndefined();
  });

  it("tightens an exclusive maximum for integers", () => {
    const field = only({ n: { type: "integer", exclusiveMaximum: 5 } }, []);
    expect(numberBounds(field).max).toBe(4);
  });

  it("stores undefined for an empty required number", () => {
    expect(numberEdit(null)).toBeUndefined();
    expect(numberEdit(4)).toBe(4);
  });
});

describe("W21 an exclusive float bound rejects the boundary value", () => {
  const field = only({ wait_seconds: { type: "number", exclusiveMinimum: 0 } }, ["wait_seconds"]);

  it("reports the boundary and values below it", () => {
    expect(numberIssue(field, 0)).toBe("Must be greater than 0.");
    expect(numberIssue(field, -1)).toBe("Must be greater than 0.");
    expect(numberIssue(field, 0.01)).toBeNull();
  });

  it("keeps an inclusive bound valid at the boundary and rejects an exclusive maximum", () => {
    const inclusive = only({ n: { type: "number", minimum: 0, maximum: 4 } }, []);
    expect(numberIssue(inclusive, 0)).toBeNull();
    expect(numberIssue(inclusive, 5)).toBe("Must be at most 4.");
    const exclusive = only({ n: { type: "number", exclusiveMaximum: 4 } }, []);
    expect(numberIssue(exclusive, 4)).toBe("Must be less than 4.");
  });
});

describe("W22 a required number gets a valid first value", () => {
  it("reports the missing value and seeds the minimum so the node is a valid draft node", () => {
    const field = only({ seconds: { type: "number" } }, ["seconds"]);
    expect(numberIssue(field, undefined)).toBe("Enter a number.");
    const schema = {
      type: "object",
      properties: { id: { type: "string" }, kind: { const: "wait" }, seconds: { type: "number" } },
      required: ["id", "kind", "seconds"],
    };
    const node = nodeFromSchema(JSON.parse(JSON.stringify(schema)), "wait", "w");
    expect(node).toEqual({ id: "w", kind: "wait", seconds: 0 });
    expect(isNode(node)).toBe(true);
  });

  it("does not ask for an optional number or one that has a default", () => {
    expect(numberIssue(only({ n: { type: "number" } }, []), undefined)).toBeNull();
    const defaulted = only({ n: { type: "number", default: 3 } }, ["n"]);
    expect(seedValue(defaulted)).toBe(3);
  });
});

describe("an emptied required number leaves no undefined key", () => {
  it("removes the key so a node compares equal to one that never had it", () => {
    const field = only({ seconds: { type: "number" } }, ["seconds"]);
    const cleared = setKey({ id: "w", kind: "wait", seconds: 3 }, field, numberEdit(null));
    expect(Object.hasOwn(cleared, "seconds")).toBe(false);
    expect(sameValue(cleared, { id: "w", kind: "wait" })).toBe(true);
  });
});
