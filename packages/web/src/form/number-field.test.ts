import { describe, expect, it } from "vitest";
import { type Field, fieldsFromSchema, numberBounds, numberEdit, seedValue } from "./schema-form";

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
    expect(seedValue(field)).toBe(1);
  });

  it("keeps an inclusive minimum as written", () => {
    const field = only({ n: { type: "integer", minimum: 0 } }, ["n"]);
    expect(numberBounds(field).min).toBe(0);
    expect(seedValue(field)).toBe(0);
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
