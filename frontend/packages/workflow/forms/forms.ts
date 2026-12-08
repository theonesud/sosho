import type { JsonValue } from "../model/schema/json";
import type { ValueType } from "../model/schema/workflow";
import { emptyValue } from "../model/value-type";

export interface FormField {
  readonly name: string;
  readonly type: ValueType;
  readonly initial: JsonValue | null;
}

export type FormValues = Readonly<Record<string, JsonValue | undefined>>;

export function initialValues(fields: readonly FormField[]): FormValues {
  return Object.fromEntries(
    fields.map((field) => {
      if (field.initial !== null) return [field.name, field.initial];
      const blank = field.type.kind === "text" || field.type.kind === "number";
      return [field.name, blank ? undefined : emptyValue(field.type)];
    }),
  );
}

export function submitValues(values: FormValues): Record<string, JsonValue> {
  const out: Record<string, JsonValue> = {};
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) out[name] = value;
  }
  return out;
}

const FIELD_OF_MESSAGE = /^(?:value\.)?([A-Za-z_][A-Za-z0-9_]*)/;

export function problemsByPort(
  items: readonly { readonly port: string; readonly message: string }[],
): ReadonlyMap<string, string[]> {
  const found = new Map<string, string[]>();
  for (const item of items) found.set(item.port, [...(found.get(item.port) ?? []), item.message]);
  return found;
}

export function problemsByField(messages: readonly string[]): ReadonlyMap<string, string[]> {
  const found = new Map<string, string[]>();
  for (const message of messages) {
    const name = FIELD_OF_MESSAGE.exec(message)?.[1] ?? "";
    found.set(name, [...(found.get(name) ?? []), message]);
  }
  return found;
}
