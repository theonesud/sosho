import { actionsOf } from "../actions";
import type { Issue, JsonObject, JsonValue } from "../api/schema";
import { isJsonObject } from "../api/schema";
import { type Field, fieldValue } from "./field-model";
import { ENTER_NUMBER, ENTER_TEXT, rejectedProblems } from "./node-rules";

export function numberIssue(field: Field, value: JsonValue | undefined): string | null {
  if (field.type !== "number") return null;
  if (typeof value !== "number") {
    return field.required && field.defaultValue === undefined ? ENTER_NUMBER : null;
  }
  const { min, max } = field;
  if (min !== undefined && (field.minExclusive ? value <= min : value < min)) {
    return field.minExclusive ? `Must be greater than ${min}.` : `Must be at least ${min}.`;
  }
  if (max !== undefined && (field.maxExclusive ? value >= max : value > max)) {
    return field.maxExclusive ? `Must be less than ${max}.` : `Must be at most ${max}.`;
  }
  return null;
}

const HUMAN_DEFAULT = "default_action";

const WORKFLOW_KEYS: ReadonlySet<string> = new Set(["workflow_id", "source_workflow_id"]);
const CHOICE_KEYS: ReadonlySet<string> = new Set(["tool", "role", "queue"]);

function requiredIssue(field: Field, value: JsonValue | undefined): string | null {
  if (!field.required || (field.type !== "string" && field.type !== "enum")) return null;
  if (value !== undefined && value !== null && value !== "") return null;
  if (WORKFLOW_KEYS.has(field.key)) return "Choose a workflow.";
  if (field.type === "enum" || CHOICE_KEYS.has(field.key)) {
    return `Choose a ${field.label.toLowerCase()}.`;
  }
  return ENTER_TEXT;
}

export function fieldIssue(
  field: Field,
  value: JsonValue | undefined,
  draft: JsonObject = {},
): string | null {
  const number = numberIssue(field, value);
  if (number !== null) return number;
  const missing = requiredIssue(field, value);
  if (missing !== null) return missing;
  if (field.type === "string" && field.pattern && typeof value === "string" && value !== "") {
    return matchesPattern(field.pattern, value) === "mismatch"
      ? "Use the format that this field needs."
      : null;
  }
  if (field.type === "array" && Array.isArray(value) && value.length < field.minItems) {
    return `Add at least ${field.minItems}.`;
  }
  if (field.key === HUMAN_DEFAULT && draft.kind === "human" && typeof value === "string") {
    return actionsOf(draft.actions).includes(value) ? null : "Choose one of the selected actions.";
  }
  if (field.key === "default_value" && draft.kind === "human" && needsDefaultValue(draft, value)) {
    return "Enter a default value for this default action.";
  }
  return null;
}

function collect(
  field: Field,
  path: string,
  own: JsonValue | undefined,
  draft: JsonObject,
  out: Map<string, string>,
): void {
  if (field.type === "const") return;
  const message = fieldIssue(field, own, draft);
  if (message !== null) out.set(path, message);
  if (field.type === "object" && isJsonObject(own)) {
    for (const sub of field.fields) {
      collect(sub, `${path}.${sub.key}`, fieldValue(sub, own), draft, out);
    }
  }
  if (field.type === "array" && Array.isArray(own)) {
    own.forEach((entry, index) => {
      collect({ ...field.item, key: "" }, `${path}.${index}`, entry, draft, out);
    });
  }
}

export function clientProblems(
  fields: readonly Field[],
  draft: JsonObject,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const field of fields) collect(field, field.key, fieldValue(field, draft), draft, out);
  return out;
}

function needsDefaultValue(draft: JsonObject, value: JsonValue | undefined): boolean {
  const action = draft.default_action;
  return (action === "input" || action === "edit") && (value === undefined || value === null);
}

type PatternResult = "match" | "mismatch" | "uncheckable";

export function matchesPattern(pattern: string, value: string): PatternResult {
  let expression: RegExp;
  try {
    expression = new RegExp(pattern);
  } catch {
    return "uncheckable";
  }
  return expression.test(value) ? "match" : "mismatch";
}

export function placeProblems(
  fields: readonly Field[],
  issues: readonly Issue[],
  rejected: JsonObject | null,
): { readonly problems: Map<string, string>; readonly loose: readonly string[] } {
  const keys = new Set(fields.map((field) => field.key));
  const problems = new Map<string, string>();
  const loose: string[] = [];
  for (const entry of issues) {
    const { field } = entry;
    if (field === undefined || field === null || !keys.has(field)) loose.push(entry.message);
    else if (!problems.has(field)) problems.set(field, entry.message);
  }
  for (const [key, message] of rejected === null ? [] : rejectedProblems(rejected)) {
    if (keys.has(key)) problems.set(key, message);
    else loose.push(message);
  }
  return { problems, loose };
}
