import {
  type Catalog,
  type JsonObject,
  jsonObject,
  type Node,
  type WorkflowDraft,
} from "../api/schema";
import { type FieldProblems, NO_PROBLEMS } from "../state/field-problems";
import { type Field, fieldsFromSchema, groupFields } from "./field-model";
import { clientProblems } from "./field-rules";
import { hiddenKeys, retryVisible } from "./node-rules";
import { requiredErrors } from "./trigger-model";

export function toObject(node: Node): JsonObject {
  const parsed = jsonObject.safeParse(node);
  return parsed.success ? parsed.data : {};
}

export function retryAllowed(node: JsonObject, catalog: Catalog | null): boolean {
  if (node.kind !== "tool" || catalog === null) return true;
  return retryVisible(catalog.tools.find((item) => item.name === node.tool));
}

interface VisibleFields {
  readonly main: readonly Field[];
  readonly advanced: readonly Field[];
  readonly all: readonly Field[];
}

const GROUPS = new WeakMap<JsonObject, ReturnType<typeof groupFields>>();

function groupsOf(schema: JsonObject) {
  const cached = GROUPS.get(schema);
  if (cached !== undefined) return cached;
  const groups = groupFields(fieldsFromSchema(schema));
  GROUPS.set(schema, groups);
  return groups;
}

export function visibleFields(
  schema: JsonObject,
  draft: JsonObject,
  catalog: Catalog | null,
): VisibleFields {
  const groups = groupsOf(schema);
  const hidden = hiddenKeys(draft, catalog);
  const shown = (list: readonly Field[]) => list.filter((field) => !hidden.has(field.key));
  const advanced = retryAllowed(draft, catalog)
    ? shown(groups.advanced)
    : shown(groups.advanced).filter((field) => field.key !== "retry");
  const main = shown(groups.main);
  return { main, advanced, all: [...main, ...advanced] };
}

function nodeProblems(node: Node, catalog: Catalog | null): ReadonlyMap<string, string> {
  if (node.kind === "trigger") {
    const entries = Object.entries(requiredErrors(node)).flatMap(([field, text]) =>
      text === undefined ? [] : [[`trigger.${field}`, text] as const],
    );
    return new Map(entries);
  }
  const schema = catalog?.kinds.find((item) => item.kind === node.kind)?.json_schema;
  if (schema === undefined) return new Map();
  const draft = toObject(node);
  return clientProblems(visibleFields(schema, draft, catalog).all, draft);
}

const NODE_PROBLEMS = new WeakMap<Catalog, WeakMap<Node, ReadonlyMap<string, string>>>();

function cachedNodeProblems(node: Node, catalog: Catalog | null) {
  if (catalog === null) return nodeProblems(node, catalog);
  const byNode = NODE_PROBLEMS.get(catalog) ?? new WeakMap<Node, ReadonlyMap<string, string>>();
  NODE_PROBLEMS.set(catalog, byNode);
  const cached = byNode.get(node);
  if (cached !== undefined) return cached;
  const found = nodeProblems(node, catalog);
  byNode.set(node, found);
  return found;
}

export function workflowProblems(workflow: WorkflowDraft, catalog: Catalog | null): FieldProblems {
  const found = new Map<string, ReadonlyMap<string, string>>();
  for (const node of workflow.nodes) {
    const own = cachedNodeProblems(node, catalog);
    if (own.size > 0) found.set(node.id, own);
  }
  return found.size === 0 ? NO_PROBLEMS : found;
}

export function mergeProblems(local: FieldProblems, computed: FieldProblems): FieldProblems {
  if (computed.size === 0) return local;
  if (local.size === 0) return computed;
  const merged = new Map(computed);
  for (const [nodeId, fields] of local) {
    const own = computed.get(nodeId) ?? new Map<string, string>();
    const known = new Set(own.values());
    const extra = [...fields].filter(([, message]) => !known.has(message));
    if (extra.length > 0) merged.set(nodeId, new Map([...own, ...extra]));
  }
  return merged;
}
