import { actionsOf, fixedDefault } from "../actions";
import type { Catalog, JsonObject, JsonValue, Node, WorkflowSummary } from "../api/schema";
import { node as nodeSchema } from "../api/schema";
import { nodeDisplayName, workflowDisplayName } from "../display";

export const UNIT_KEYS: ReadonlySet<string> = new Set([
  "seconds",
  "wait_seconds",
  "timeout_seconds",
]);
export const TEMPLATE_KEYS: ReadonlySet<string> = new Set([
  "prompt",
  "system",
  "instructions",
  "task",
  "show",
  "args",
  "input",
]);

const textOf = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

function isDirectRole(role: string, catalog: Catalog | null): boolean {
  return catalog?.direct_roles.includes(role) ?? false;
}

function roleOptions(kind: string, catalog: Catalog | null): readonly string[] | null {
  if (catalog === null) return null;
  return kind === "llm" ? [...catalog.pi_roles, ...catalog.direct_roles] : catalog.pi_roles;
}

export function hiddenKeys(node: JsonObject, catalog: Catalog | null): ReadonlySet<string> {
  const hidden = new Set<string>();
  const entry = catalog?.kinds.find((item) => item.kind === node.kind);
  if (entry && !entry.queue) hidden.add("queue");
  if (entry && !entry.retry) hidden.add("retry");
  if (entry && !entry.timeout) hidden.add("timeout_seconds");
  if (node.kind === "llm") {
    const direct = isDirectRole(textOf(node.role), catalog);
    for (const key of direct ? ["thinking"] : ["temperature", "max_tokens"]) hidden.add(key);
  }
  return hidden;
}

export function placeholderFor(
  key: string,
  node: JsonObject,
  catalog: Catalog | null,
): string | undefined {
  if (node.kind !== "llm") return undefined;
  const defaults = catalog?.role_defaults[textOf(node.role)];
  if (!defaults) return undefined;
  if (key !== "temperature" && key !== "max_tokens" && key !== "timeout_seconds") return undefined;
  const value = defaults[key];
  return value === null ? undefined : String(value);
}

function branchNamesOf(node: JsonObject): readonly string[] {
  if (!Array.isArray(node.branches)) return [];
  const names: string[] = [];
  for (const entry of node.branches) {
    const name =
      typeof entry === "object" && entry !== null && !Array.isArray(entry) ? entry.name : "";
    if (typeof name === "string" && name !== "") names.push(name);
  }
  return names;
}

function runsOnHost(node: JsonObject, catalog: Catalog): boolean {
  if (node.kind === "agent") return true;
  return node.kind === "llm" && !isDirectRole(textOf(node.role), catalog);
}

export function choiceOverride(
  key: string,
  node: JsonObject,
  catalog: Catalog | null,
): readonly string[] | null {
  if (catalog === null) return null;
  const kind = textOf(node.kind);
  if (key === "role") return roleOptions(kind, catalog);
  if (key === "queue") {
    const names = Object.keys(catalog.queues);
    return runsOnHost(node, catalog)
      ? names.filter((name) => name === "host")
      : names.filter((name) => name !== "host");
  }
  if (key === "default" && kind === "router") return branchNamesOf(node);
  if (key === "default_action" && kind === "human") return actionsOf(node.actions);
  return null;
}

export function workflowLabel(id: string, workflows: readonly WorkflowSummary[]): string {
  return workflowDisplayName(workflows.find((workflow) => workflow.id === id)?.name);
}

export function latestVersionOf(id: string, workflows: readonly WorkflowSummary[]): number {
  return workflows.find((workflow) => workflow.id === id)?.latest_version ?? 1;
}

export interface TemplateRef {
  readonly label: string;
  readonly text: string;
}

export function templateRefs(
  upstream: readonly Node[],
  catalog: Catalog | null,
): readonly TemplateRef[] {
  const refs: TemplateRef[] = [
    { label: "Run input", text: "{{ input }}" },
    { label: "Loop iteration", text: "{{ loop.iteration }}" },
  ];
  for (const node of upstream) {
    const outputs = catalog?.kinds.find((item) => item.kind === node.kind)?.outputs ?? [];
    const name = nodeDisplayName(node);
    if (outputs.length === 0)
      refs.push({ label: `${name}: whole output`, text: `{{ nodes.${node.id} }}` });
    for (const output of outputs) {
      if (output === "data" && node.kind === "llm" && node.json_output !== true) continue;
      refs.push({ label: `${name}: ${output}`, text: `{{ nodes.${node.id}.${output} }}` });
    }
  }
  return refs;
}

export function insertAt(text: string, insert: string, at: number | null): string {
  const point = at === null ? text.length : Math.min(Math.max(at, 0), text.length);
  return `${text.slice(0, point)}${insert}${text.slice(point)}`;
}

function insideString(before: string): boolean {
  let inside = false;
  for (let at = 0; at < before.length; at += 1) {
    const char = before[at];
    if (char === "\\" && inside) at += 1;
    else if (char === '"') inside = !inside;
  }
  return inside;
}

export function insertJson(text: string, insert: string, at: number | null): string {
  const point = at === null ? text.length : Math.min(Math.max(at, 0), text.length);
  return insertAt(text, insideString(text.slice(0, point)) ? insert : JSON.stringify(insert), at);
}

function without(node: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(node).filter(([key]) => !keys.includes(key)));
}

export function pruneForRole(node: JsonObject, catalog: Catalog | null): JsonObject {
  if (node.kind !== "llm" || catalog === null) return node;
  if (isDirectRole(textOf(node.role), catalog)) {
    return without(node, node.queue === "host" ? ["thinking", "queue"] : ["thinking"]);
  }
  const queue = node.queue === undefined || node.queue === null || node.queue === "host";
  return without(
    node,
    queue ? ["temperature", "max_tokens"] : ["temperature", "max_tokens", "queue"],
  );
}

export function resetHumanDefault(node: JsonObject): JsonObject {
  if (node.kind !== "human" || !Array.isArray(node.actions) || node.actions.length === 0) {
    return node;
  }
  const fixed = fixedDefault(node.actions, textOf(node.default_action));
  return fixed === undefined ? node : { ...node, default_action: fixed };
}

export const ENTER_NUMBER = "Enter a number.";
export const ENTER_TEXT = "Enter text.";

const EXPECTED_TEXT: Readonly<Record<string, string>> = {
  number: ENTER_NUMBER,
  string: ENTER_TEXT,
  boolean: "Choose on or off.",
  object: "Enter a JSON object.",
  record: "Enter a JSON object.",
  array: "Enter a JSON list.",
};

export function rejectedProblems(draft: JsonObject): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const parsed = nodeSchema.safeParse(draft);
  if (parsed.success) return out;
  for (const entry of parsed.error.issues) {
    const [key] = entry.path;
    const name = typeof key === "string" ? key : "";
    if (out.has(name)) continue;
    const expected = entry.code === "invalid_type" ? EXPECTED_TEXT[entry.expected] : undefined;
    out.set(name, expected ?? "Use a valid value.");
  }
  return out;
}

export function retryVisible(tool: { readonly idempotent: boolean } | undefined) {
  return tool === undefined || tool.idempotent;
}
