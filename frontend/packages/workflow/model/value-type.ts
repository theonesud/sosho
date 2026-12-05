import type { JsonValue } from "./schema/json";
import type { NamedType, ValueType } from "./schema/workflow";

export const TEXT: ValueType = { kind: "text" };
export const NUMBER: ValueType = { kind: "number" };
export const YES_NO: ValueType = { kind: "yes_no" };

export type TypeKind = ValueType["kind"];

export const TYPE_KINDS: readonly { readonly kind: TypeKind; readonly label: string }[] = [
  { kind: "text", label: "Text" },
  { kind: "number", label: "Number" },
  { kind: "yes_no", label: "Yes or no" },
  { kind: "choice", label: "Choice" },
  { kind: "list", label: "List" },
  { kind: "object", label: "Object" },
];

export function sameType(left: ValueType, right: ValueType): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case "choice":
      return (
        right.kind === "choice" &&
        left.options.length === right.options.length &&
        left.options.every((option, at) => option === right.options[at])
      );
    case "list":
      return right.kind === "list" && sameType(left.item, right.item);
    case "object":
      return (
        right.kind === "object" &&
        left.fields.length === right.fields.length &&
        left.fields.every((field, at) => {
          const other = right.fields[at];
          return (
            other !== undefined && field.name === other.name && sameType(field.type, other.type)
          );
        })
      );
    default:
      return true;
  }
}

export function typeOfKind(kind: TypeKind): ValueType {
  switch (kind) {
    case "choice":
      return { kind, options: ["option"] };
    case "list":
      return { kind, item: TEXT };
    case "object":
      return { kind, fields: [{ name: "field", type: TEXT }] };
    default:
      return { kind };
  }
}

export function typeLabel(type: ValueType): string {
  switch (type.kind) {
    case "text":
      return "text";
    case "number":
      return "number";
    case "yes_no":
      return "yes/no";
    case "choice":
      return "choice";
    case "list":
      return `list of ${typeLabel(type.item)}`;
    case "object":
      return "object";
  }
}

export function fieldTypeOf(type: ValueType, path: string): ValueType | null {
  let current: ValueType | null = type;
  for (const name of path.split(".").slice(1)) {
    if (current?.kind !== "object") return null;
    current = current.fields.find((field) => field.name === name)?.type ?? null;
  }
  return current;
}

export function objectFields(type: ValueType): readonly NamedType[] {
  return type.kind === "object" ? type.fields : [];
}

export function emptyValue(type: ValueType): JsonValue {
  switch (type.kind) {
    case "text":
      return "";
    case "number":
      return 0;
    case "yes_no":
      return false;
    case "choice":
      return type.options[0] ?? "";
    case "list":
      return [];
    case "object":
      return Object.fromEntries(type.fields.map((field) => [field.name, emptyValue(field.type)]));
  }
}

export function previewValue(value: JsonValue): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

const IDENTIFIER_CHARS = /[^A-Za-z0-9_]/g;
const MAX_NAME = 64;

export function cleanName(raw: string): string {
  return raw
    .replace(IDENTIFIER_CHARS, "")
    .replace(/^[^A-Za-z]+/, "")
    .slice(0, MAX_NAME);
}
