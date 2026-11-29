import { Button } from "@ui-sdk/react/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { FieldDescription, FieldLabel, Field as UiField } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useMemo, useState } from "react";
import type { Catalog, JsonObject, JsonValue, Node, WorkflowSummary } from "../api/schema";
import { isJsonObject, isJsonValue, isNode, jsonObject } from "../api/schema";
import { Icon } from "../ui/primitives";
import {
  JsonControl,
  MultiSelect,
  NumberControl,
  SingleSelect,
  SwitchControl,
  TextControl,
} from "./controls";

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

interface IdFieldProps {
  readonly id: string;
  readonly taken: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onRename: (id: string) => void;
}

function IdField({ id, taken, disabled, onRename }: IdFieldProps) {
  const [text, setText] = useState(id);
  const [error, setError] = useState<string | null>(null);

  function commit() {
    if (text === id) return setError(null);
    if (!ID_PATTERN.test(text))
      return setError("Start with a letter. Use letters, digits, - or _.");
    if (taken.has(text)) return setError("Another node uses this id.");
    setError(null);
    onRename(text);
  }

  return (
    <UiField invalid={error !== null}>
      <FieldLabel>Reference id</FieldLabel>
      <Input
        aria-label="Reference id"
        className="mono"
        value={text}
        disabled={disabled}
        spellCheck={false}
        onValueChange={setText}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <FieldDescription>Templates use this id to refer to the node.</FieldDescription>
      {error === null ? null : <span className="form-error">{error}</span>}
    </UiField>
  );
}

interface NodeFormProps {
  readonly node: Node;
  readonly schema: JsonObject;
  readonly catalog: Catalog | null;
  readonly taken: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly workflows?: readonly WorkflowSummary[];
  readonly onChange: (node: Node) => void;
}

export function toObject(node: Node): JsonObject {
  const parsed = jsonObject.safeParse(node);
  return parsed.success ? parsed.data : {};
}

export function NodeForm({
  node,
  schema,
  catalog,
  taken,
  disabled,
  workflows,
  onChange,
}: NodeFormProps) {
  const draft = useMemo(() => toObject(node), [node]);
  const change = (next: JsonObject) => {
    if (isNode(next)) onChange(next);
  };
  const groups = useMemo(() => groupFields(fieldsFromSchema(schema)), [schema]);
  const advanced = retryAllowed(node, catalog)
    ? groups.advanced
    : groups.advanced.filter((item) => item.key !== "retry");
  const env: FormEnv = { catalog, disabled, workflows: workflows ?? [] };
  const idText = node.id;

  return (
    <div className="form">
      <FieldList fields={groups.main} value={draft} env={env} onChange={(next) => change(next)} />
      <Collapsible className="form-advanced">
        <CollapsibleTrigger>
          <span>Advanced</span>
          <Icon name="chevronRight" size={14} />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="form-fields">
            <IdField
              key={idText}
              id={idText}
              taken={taken}
              disabled={disabled}
              onRename={(id) => change({ ...draft, id })}
            />
            <FieldList
              fields={advanced}
              value={draft}
              env={env}
              onChange={(next) => change(next)}
            />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

export interface FormEnv {
  readonly catalog: Catalog | null;
  readonly disabled: boolean;
  readonly workflows: readonly WorkflowSummary[];
}

interface FieldViewProps {
  readonly field: Field;
  readonly value: JsonValue | undefined;
  readonly env: FormEnv;
  readonly onChange: (value: JsonValue | undefined) => void;
}

const asText = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
const asStrings = (value: JsonValue | undefined): readonly string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

function StringControl({ field, value, env, onChange }: FieldViewProps) {
  if (field.type !== "string" && field.type !== "enum") return null;
  const choices = choicesFor(field.key, env.catalog, env.workflows);
  const options = choices ?? (field.type === "enum" ? field.options : null);
  if (options) {
    return (
      <SingleSelect
        label={field.label}
        value={asText(value)}
        options={options}
        optional={!field.required}
        disabled={env.disabled}
        onChange={onChange}
      />
    );
  }
  return (
    <TextControl
      label={field.label}
      value={asText(value)}
      multiline={field.type === "string" && field.multiline}
      mono={field.key === "cron"}
      disabled={env.disabled}
      onChange={onChange}
    />
  );
}

function Control(props: FieldViewProps) {
  const { field, value, env, onChange } = props;
  const { disabled } = env;
  switch (field.type) {
    case "string":
    case "enum":
      return <StringControl {...props} />;
    case "number":
      return (
        <NumberControl
          label={field.label}
          value={typeof value === "number" ? value : null}
          integer={field.integer}
          min={numberBounds(field).min}
          max={numberBounds(field).max}
          disabled={disabled}
          onChange={(next) => onChange(numberEdit(next))}
        />
      );
    case "boolean":
      return (
        <SwitchControl
          label={field.label}
          checked={value === true}
          disabled={disabled}
          onChange={onChange}
        />
      );
    case "json":
      return (
        <JsonControl label={field.label} value={value} disabled={disabled} onChange={onChange} />
      );
    case "array":
      return <ArrayControl {...props} />;
    case "object":
      return (
        <FieldList
          fields={field.fields}
          value={isJsonObject(value) ? value : {}}
          env={env}
          onChange={onChange}
        />
      );
    case "const":
      return null;
  }
}

function ArrayControl({ field, value, env, onChange }: FieldViewProps) {
  if (field.type !== "array") return null;
  const { item } = field;
  const choices =
    choicesFor(field.key, env.catalog, env.workflows) ??
    (item.type === "enum" ? item.options : null);
  if (choices && item.type !== "object") {
    return (
      <MultiSelect
        label={field.label}
        value={asStrings(value)}
        options={choices}
        disabled={env.disabled}
        onChange={onChange}
      />
    );
  }
  const items: readonly JsonValue[] = Array.isArray(value) ? value : [];
  return (
    <div className="form-list">
      {items.map((entry, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: list items have no id
        <div className="form-list-item" key={index}>
          <FieldView
            field={{ ...item, label: `${field.label} ${index + 1}` }}
            value={entry}
            env={env}
            onChange={(next) =>
              onChange(items.map((old, at) => (at === index ? (next ?? null) : old)))
            }
          />
          <Button
            data-variant="ghost"
            aria-label={`Remove ${field.label} ${index + 1}`}
            disabled={env.disabled}
            onClick={() => onChange(items.filter((_, at) => at !== index))}
          >
            <Icon name="x" />
          </Button>
        </div>
      ))}
      <Button
        data-variant="secondary"
        disabled={env.disabled}
        onClick={() => onChange([...items, seedValue({ ...item, required: true }) ?? null])}
      >
        <Icon name="plus" />
        Add {field.label.toLowerCase()}
      </Button>
    </div>
  );
}

export function FieldView(props: FieldViewProps) {
  const { field } = props;
  if (field.type === "const") return null;
  const hint = field.description;
  const grouped = field.type === "object" || field.type === "array";
  if (field.type === "boolean") {
    return (
      <UiField className="form-row">
        <FieldLabel>{field.label}</FieldLabel>
        <Control {...props} />
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      </UiField>
    );
  }
  const problem = numberIssue(field, props.value);
  return (
    <UiField
      className={grouped ? "form-group" : ""}
      {...(problem === null ? {} : { invalid: true })}
    >
      <FieldLabel>{field.label}</FieldLabel>
      <Control {...props} />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      {problem === null ? null : <span className="form-error">{problem}</span>}
    </UiField>
  );
}

interface FieldListProps {
  readonly fields: readonly Field[];
  readonly value: JsonObject;
  readonly env: FormEnv;
  readonly onChange: (value: JsonObject) => void;
}

export function applyRoleDefaults(
  value: JsonObject,
  role: string,
  catalog: Catalog | null,
): JsonObject {
  const defaults = catalog?.role_defaults[role];
  if (!defaults) return value;
  return {
    ...value,
    temperature: defaults.temperature,
    max_tokens: defaults.max_tokens,
    timeout_seconds: defaults.timeout_seconds,
  };
}

export function FieldList({ fields, value, env, onChange }: FieldListProps) {
  return (
    <div className="form-fields">
      {fields.map((field) => (
        <FieldView
          key={field.key}
          field={field}
          value={fieldValue(field, value)}
          env={env}
          onChange={(next) => {
            const out = setKey(value, field, next);
            onChange(
              field.key === "role" && typeof next === "string" && value.kind === "llm"
                ? applyRoleDefaults(out, next, env.catalog)
                : out,
            );
          }}
        />
      ))}
    </div>
  );
}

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

export function numberIssue(field: Field, value: JsonValue | undefined): string | null {
  if (field.type !== "number") return null;
  if (typeof value !== "number") {
    return field.required && field.defaultValue === undefined ? "Enter a number." : null;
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

export const numberEdit = (next: number | null): number | undefined => next ?? undefined;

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

export interface FieldGroups {
  readonly main: readonly Field[];
  readonly advanced: readonly Field[];
}

export function retryAllowed(node: Node, catalog: Catalog | null): boolean {
  if (node.kind !== "tool" || catalog === null) return true;
  const entry = catalog.tools.find((item) => item.name === node.tool);
  return entry === undefined || entry.idempotent;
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

export interface FieldBase {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  readonly required: boolean;
  readonly nullable: boolean;
  readonly defaultValue?: JsonValue;
}

export type FieldShape =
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
export const ADVANCED_KEYS: readonly string[] = [
  "retry",
  "timeout_seconds",
  "queue",
  "continue_on_error",
];

const IDENTIFIER_PATTERN = "^[A-Za-z][A-Za-z0-9_-]{0,63}$";

function seedArray(field: Field & { readonly type: "array" }): JsonValue {
  const item = { ...field.item, required: true };
  if (seedValue(item) === undefined) return [];
  return Array.from({ length: field.minItems }, () => seedValue(item) ?? null);
}

function seedString(field: Field & { readonly type: "string" }): string {
  if (field.pattern === IDENTIFIER_PATTERN) return "branch_1";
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
  return { id, kind, ...seeded, ...(kind === "llm" ? { role: "local-uncensored" } : {}) };
}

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
    case "skill":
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
