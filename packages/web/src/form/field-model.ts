import type { Catalog, JsonObject, JsonValue, WorkflowSummary } from "../api/schema";
import { isJsonObject, isJsonValue } from "../api/schema";

export const IDENTIFIER_PATTERN = "^[A-Za-z][A-Za-z0-9_-]{0,63}$";

const LONG_TEXT_KEYS: ReadonlySet<string> = new Set([
  "prompt",
  "system",
  "instructions",
  "task",
  "description",
]);
const LONG_TEXT_LENGTH = 200;
const MAX_FIELD_DEPTH = 6;

function humanize(key: string): string {
  const spaced = key.replaceAll("_", " ").trim();
  return spaced === "" ? key : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const numberOf = (value: JsonValue | undefined): number | undefined =>
  typeof value === "number" ? value : undefined;

function stringList(value: JsonValue | undefined): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  return value.every((entry) => typeof entry === "string") ? value.map(String) : null;
}

function stringShape(schema: JsonObject, key: string): FieldShape {
  const max = numberOf(schema.maxLength);
  const multiline = LONG_TEXT_KEYS.has(key) || (max !== undefined && max > LONG_TEXT_LENGTH);
  const pattern = typeof schema.pattern === "string" ? { pattern: schema.pattern } : {};
  return { type: "string", multiline, ...pattern };
}

function numberShape(schema: JsonObject): FieldShape {
  const inclusiveMin = numberOf(schema.minimum);
  const inclusiveMax = numberOf(schema.maximum);
  const min = inclusiveMin ?? numberOf(schema.exclusiveMinimum);
  const max = inclusiveMax ?? numberOf(schema.exclusiveMaximum);
  return {
    type: "number",
    integer: schema.type === "integer",
    ...(min !== undefined ? { min, minExclusive: inclusiveMin === undefined } : {}),
    ...(max !== undefined ? { max, maxExclusive: inclusiveMax === undefined } : {}),
  };
}

export function numberBounds(field: Field): { min?: number; max?: number } {
  if (field.type !== "number") return {};
  const step = field.integer ? 1 : 0;
  return {
    ...(field.min !== undefined ? { min: field.minExclusive ? field.min + step : field.min } : {}),
    ...(field.max !== undefined ? { max: field.maxExclusive ? field.max - step : field.max } : {}),
  };
}

function shapeOf(schema: JsonObject, key: string, defs: JsonObject, depth: number): FieldShape {
  if (schema.const !== undefined) return { type: "const", value: schema.const };
  const options = stringList(schema.enum);
  if (options) return { type: "enum", options };
  switch (schema.type) {
    case "string":
      return stringShape(schema, key);
    case "integer":
    case "number":
      return numberShape(schema);
    case "boolean":
      return { type: "boolean" };
    case "array": {
      const items = isJsonObject(schema.items) ? schema.items : {};
      const item = buildField("", items, defs, true, depth + 1);
      return { type: "array", item, minItems: numberOf(schema.minItems) ?? 0 };
    }
    case "object":
      if (isJsonObject(schema.properties) && depth < MAX_FIELD_DEPTH) {
        return { type: "object", fields: buildFields(schema, defs, depth + 1) };
      }
      return { type: "json" };
    default:
      return { type: "json" };
  }
}

function buildField(
  key: string,
  raw: JsonObject,
  defs: JsonObject,
  required: boolean,
  depth: number,
): Field {
  const { schema, nullable } = resolve(raw, defs);
  const description =
    typeof schema.description === "string" ? { description: schema.description } : {};
  const defaultValue = isJsonValue(schema.default) ? { defaultValue: schema.default } : {};
  const shape = shapeOf(schema, key, defs, depth);
  return {
    key,
    label: humanize(key),
    required,
    nullable,
    ...description,
    ...defaultValue,
    ...shape,
  };
}

function buildFields(schema: JsonObject, defs: JsonObject, depth: number): readonly Field[] {
  const props = isJsonObject(schema.properties) ? schema.properties : {};
  const required = new Set(stringList(schema.required) ?? []);
  const fields: Field[] = [];
  for (const [key, value] of Object.entries(props)) {
    if (isJsonObject(value)) fields.push(buildField(key, value, defs, required.has(key), depth));
  }
  return fields;
}

export function fieldsFromSchema(root: JsonObject): readonly Field[] {
  const defs = isJsonObject(root.$defs) ? root.$defs : {};
  return buildFields(root, defs, 0);
}

interface FieldGroups {
  readonly main: readonly Field[];
  readonly advanced: readonly Field[];
}

export function groupFields(fields: readonly Field[]): FieldGroups {
  const advanced = fields.filter((field) => ADVANCED_KEYS.includes(field.key));
  const main = fields.filter(
    (field) => !HIDDEN_KEYS.has(field.key) && !ADVANCED_KEYS.includes(field.key),
  );
  return { main, advanced };
}

export interface Resolved {
  readonly schema: JsonObject;
  readonly nullable: boolean;
}

const MAX_DEPTH = 8;
const DEFS_PREFIX = "#/$defs/";

function lookup(defs: JsonObject, ref: string): JsonObject | null {
  if (!ref.startsWith(DEFS_PREFIX)) return null;
  const found = defs[ref.slice(DEFS_PREFIX.length)];
  return isJsonObject(found) ? found : null;
}

const isNullType = (schema: JsonValue): boolean => isJsonObject(schema) && schema.type === "null";

function unionOf(schema: JsonObject): readonly JsonValue[] | null {
  if (Array.isArray(schema.anyOf)) return schema.anyOf;
  return Array.isArray(schema.oneOf) ? schema.oneOf : null;
}

function resolveRef(schema: JsonObject, ref: string, defs: JsonObject, depth: number): Resolved {
  const { $ref: _ref, ...own } = schema;
  const target = lookup(defs, ref);
  return target
    ? resolve({ ...target, ...own }, defs, depth + 1)
    : { schema: own, nullable: false };
}

function resolveUnion(
  schema: JsonObject,
  union: readonly JsonValue[],
  defs: JsonObject,
  depth: number,
): Resolved {
  const nullable = union.some(isNullType);
  const rest = union.filter((entry) => !isNullType(entry));
  const { anyOf: _a, oneOf: _o, ...own } = schema;
  const only = rest.length === 1 ? rest[0] : undefined;
  if (only !== undefined && isJsonObject(only)) {
    const inner = resolve({ ...only, ...own }, defs, depth + 1);
    return { schema: inner.schema, nullable: nullable || inner.nullable };
  }
  return { schema: own, nullable };
}

function resolveTypeList(schema: JsonObject, types: readonly JsonValue[]): Resolved {
  const real = types.filter((type) => type !== "null");
  const [first] = real;
  const { type: _type, ...own } = schema;
  const single = real.length === 1 && first !== undefined ? { type: first } : {};
  return { schema: { ...own, ...single }, nullable: real.length !== types.length };
}

export function resolve(schema: JsonObject, defs: JsonObject, depth = 0): Resolved {
  if (depth > MAX_DEPTH) return { schema: {}, nullable: false };
  if (typeof schema.$ref === "string") return resolveRef(schema, schema.$ref, defs, depth);
  const union = unionOf(schema);
  if (union) return resolveUnion(schema, union, defs, depth);
  const [single] = Array.isArray(schema.allOf) ? schema.allOf : [];
  if (isJsonObject(single) && Array.isArray(schema.allOf) && schema.allOf.length === 1) {
    const { allOf: _all, ...own } = schema;
    return resolve({ ...single, ...own }, defs, depth + 1);
  }
  if (Array.isArray(schema.type)) return resolveTypeList(schema, schema.type);
  return { schema, nullable: false };
}

interface FieldBase {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  readonly required: boolean;
  readonly nullable: boolean;
  readonly defaultValue?: JsonValue;
}

type FieldShape =
  | { readonly type: "string"; readonly multiline: boolean; readonly pattern?: string }
  | { readonly type: "enum"; readonly options: readonly string[] }
  | {
      readonly type: "number";
      readonly integer: boolean;
      readonly min?: number;
      readonly max?: number;
      readonly minExclusive?: boolean;
      readonly maxExclusive?: boolean;
    }
  | { readonly type: "boolean" }
  | { readonly type: "array"; readonly item: Field; readonly minItems: number }
  | { readonly type: "object"; readonly fields: readonly Field[] }
  | { readonly type: "json" }
  | { readonly type: "const"; readonly value: JsonValue };

export type Field = FieldBase & FieldShape;

export const HIDDEN_KEYS: ReadonlySet<string> = new Set(["id", "kind"]);
const ADVANCED_KEYS: readonly string[] = ["retry", "timeout_seconds", "queue", "continue_on_error"];

function isEmpty(field: Field, value: JsonValue | undefined): boolean {
  if (value === undefined || value === null) return true;
  return (field.type === "string" || field.type === "enum") && value === "";
}

export function setKey(object: JsonObject, field: Field, value: JsonValue | undefined): JsonObject {
  const { [field.key]: _old, ...rest } = object;
  if (value === undefined || (!field.required && isEmpty(field, value))) return rest;
  return { ...rest, [field.key]: value };
}

export function fieldValue(field: Field, object: JsonObject): JsonValue | undefined {
  const own = object[field.key];
  return own === undefined ? field.defaultValue : own;
}

export function choicesFor(
  key: string,
  catalog: Catalog | null,
  workflows: readonly WorkflowSummary[] = [],
): readonly string[] | null {
  switch (key) {
    case "tool":
      return catalog === null ? null : catalog.tools.map((tool) => tool.name);
    case "skills":
      return catalog === null ? null : catalog.skills;
    case "queue":
      return catalog === null ? null : Object.keys(catalog.queues);
    case "role":
      return catalog === null ? null : catalog.pi_roles;
    case "workflow_id":
    case "source_workflow_id":
      return workflows.length === 0 ? null : workflows.map((workflow) => workflow.id);
    default:
      return null;
  }
}

export const numberEdit = (next: number | null): number | undefined => next ?? undefined;
