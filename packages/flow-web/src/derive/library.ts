import type { JsonValue } from "../api/json";
import type { ValueType } from "../api/schema";
import { valueTypeSchema } from "../api/schema";
import { NUMBER, TEXT, YES_NO } from "../model/value-type";
import type { FunctionSignature } from "./derive";

const MAX_LIST_ITEMS = 100;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const KIND_TYPES: Readonly<Record<string, ValueType>> = {
  text: TEXT,
  number: NUMBER,
  yes_no: YES_NO,
};
const CONVERSIONS = new Set(["text>number", "number>text", "yes_no>text"]);
const INVALID: FunctionSignature = {
  inputs: [],
  outputs: [],
  problems: ["The settings of this item are not valid."],
  templateSettings: [],
};

function wellFormed(type: ValueType): boolean {
  switch (type.kind) {
    case "choice":
      return type.options.length > 0 && new Set(type.options).size === type.options.length;
    case "list":
      return wellFormed(type.item);
    case "object": {
      const names = type.fields.map((field) => field.name);
      return (
        names.length > 0 &&
        new Set(names).size === names.length &&
        type.fields.every((field) => IDENTIFIER.test(field.name) && wellFormed(field.type))
      );
    }
    default:
      return true;
  }
}

function makeList(settings: Readonly<Record<string, JsonValue>>): FunctionSignature {
  const item = valueTypeSchema.safeParse(settings.item_type);
  const count = settings.count;
  const countOk =
    typeof count === "number" && Number.isInteger(count) && count >= 1 && count <= MAX_LIST_ITEMS;
  if (!item.success || !wellFormed(item.data) || !countOk) return INVALID;
  const inputs = Array.from({ length: count }, (_, at) => ({
    name: `item${at + 1}`,
    type: item.data,
    required: true,
    default: null,
  }));
  const output = {
    name: "list",
    type: { kind: "list", item: item.data } as const,
    required: true,
    default: null,
  };
  return { inputs, outputs: [output], problems: [], templateSettings: [] };
}

function convertType(settings: Readonly<Record<string, JsonValue>>): FunctionSignature {
  const source = settings.source;
  const target = settings.target;
  if (typeof source !== "string" || typeof target !== "string") return INVALID;
  const from = KIND_TYPES[source];
  const to = KIND_TYPES[target];
  if (!from || !to || !CONVERSIONS.has(`${source}>${target}`)) return INVALID;
  return {
    inputs: [{ name: "value", type: from, required: true, default: null }],
    outputs: [{ name: "result", type: to, required: true, default: null }],
    problems: [],
    templateSettings: [],
  };
}

function joinList(settings: Readonly<Record<string, JsonValue>>): FunctionSignature {
  const separator = settings.separator;
  const keys = Object.keys(settings).filter((key) => key !== "separator");
  if (keys.length > 0 || (separator !== undefined && typeof separator !== "string")) {
    return INVALID;
  }
  return {
    inputs: [{ name: "items", type: { kind: "list", item: TEXT }, required: true, default: null }],
    outputs: [{ name: "text", type: TEXT, required: true, default: null }],
    problems: [],
    templateSettings: [],
  };
}

export function builtinSignature(
  item: string,
  settings: Readonly<Record<string, JsonValue>>,
): FunctionSignature | null {
  if (item === "make_list") return makeList(settings);
  if (item === "convert_type") return convertType(settings);
  if (item === "join_list") return joinList(settings);
  return null;
}
