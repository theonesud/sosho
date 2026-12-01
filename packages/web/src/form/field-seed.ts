import type { JsonObject, JsonValue } from "../api/schema";
import { isJsonObject } from "../api/schema";
import {
  type Field,
  fieldsFromSchema,
  HIDDEN_KEYS,
  IDENTIFIER_PATTERN,
  numberBounds,
} from "./field-model";

function seedArray(field: Field & { readonly type: "array" }): JsonValue {
  const item = { ...field.item, required: true };
  if (seedValue(item) === undefined) return [];
  const out: JsonValue[] = [];
  for (let at = 0; at < field.minItems; at += 1) out.push(seedNext(item, out) ?? null);
  return out;
}

function freeBranchName(taken: readonly JsonValue[]): string {
  let at = 1;
  while (taken.includes(`branch_${at}`)) at += 1;
  return `branch_${at}`;
}

export function seedNext(field: Field, taken: readonly JsonValue[]): JsonValue | undefined {
  if (field.type === "string" && field.required && field.pattern === IDENTIFIER_PATTERN) {
    return field.defaultValue ?? freeBranchName(taken);
  }
  const seeded = seedValue(field);
  if (field.type !== "object" || !isJsonObject(seeded)) return seeded;
  const names = field.fields.filter(
    (sub) => sub.type === "string" && sub.required && sub.pattern === IDENTIFIER_PATTERN,
  );
  const renamed = names.map((sub) => {
    const used = taken.map((entry) => (isJsonObject(entry) ? entry[sub.key] : undefined));
    return [sub.key, freeBranchName(used.filter((name) => name !== undefined))] as const;
  });
  return { ...seeded, ...Object.fromEntries(renamed) };
}

function seedNumber(field: Field & { readonly type: "number" }): number | undefined {
  const { min, max } = numberBounds(field);
  if (min === undefined) return 0;
  const value = field.minExclusive && !field.integer ? min + 1 : min;
  if (max === undefined) return value;
  const over = field.maxExclusive && !field.integer ? value >= max : value > max;
  if (!over) return value;
  return !field.integer && min < max ? (min + max) / 2 : undefined;
}

function seedString(field: Field & { readonly type: "string" }): string {
  if (field.pattern === IDENTIFIER_PATTERN) return freeBranchName([]);
  return field.key === "path" ? "input.value" : "";
}

export function seedValue(field: Field): JsonValue | undefined {
  if (!field.required) return undefined;
  if (field.defaultValue !== undefined) return field.defaultValue;
  switch (field.type) {
    case "string":
      return seedString(field);
    case "enum":
      return field.options[0] ?? "";
    case "number":
      return undefined;
    case "boolean":
      return false;
    case "array":
      return seedArray(field);
    case "object":
      return seedObject(field.fields);
    case "const":
      return field.value;
    case "json":
      return null;
  }
}

function seedObject(fields: readonly Field[]): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const field of fields) {
    const value = seedValue(field);
    if (value !== undefined) out[field.key] = value;
  }
  return out;
}

export function nodeFromSchema(schema: JsonObject, kind: string, id: string): JsonObject {
  const fields = fieldsFromSchema(schema).filter((field) => !HIDDEN_KEYS.has(field.key));
  const seeded = seedObject(fields);
  const numbers = Object.fromEntries(
    fields.flatMap((field) => {
      if (field.type !== "number" || !field.required || field.defaultValue !== undefined) return [];
      const value = seedNumber(field);
      return value === undefined ? [] : [[field.key, value]];
    }),
  );
  return {
    id,
    kind,
    ...numbers,
    ...seeded,
    ...(kind === "llm" ? { role: "local-uncensored" } : {}),
  };
}
