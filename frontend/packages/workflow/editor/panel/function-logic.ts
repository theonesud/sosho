import { isJsonObject, type JsonValue } from "../../model/schema/json";
import { advancedSummary } from "../../view/advanced";

const WIRE_DERIVED: ReadonlySet<string> = new Set(["make_list", "convert_type"]);

export function startingSettings(
  item: string,
  example: Readonly<Record<string, JsonValue>>,
): Record<string, JsonValue> {
  return WIRE_DERIVED.has(item) ? {} : { ...example };
}

type Json = { readonly [key: string]: JsonValue };

export function tuningProperties(item: string, schema: Json): Readonly<Record<string, Json>> {
  if (WIRE_DERIVED.has(item) || item === "code:inline" || !isJsonObject(schema.properties)) {
    return {};
  }
  const found: Record<string, Json> = {};
  for (const [name, spec] of Object.entries(schema.properties)) {
    if (isJsonObject(spec)) found[name] = spec;
  }
  return found;
}

export function changedTuning(
  item: string,
  schema: Json,
  settings: Readonly<Record<string, JsonValue>>,
): readonly string[] {
  return Object.entries(tuningProperties(item, schema))
    .filter(([name, spec]) => name in settings && settings[name] !== spec.default)
    .map(([name]) => name.replaceAll("_", " "));
}

export function functionAdvancedSummary(changed: readonly string[], total: number): string {
  if (total === 0) return "No settings";
  return advancedSummary(changed.length === 0 ? [] : [`${changed.join(", ")} changed`]);
}
