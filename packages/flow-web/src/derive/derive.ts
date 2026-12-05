import type { JsonValue } from "../api/json";
import type { FlowNode, Port, ValueType } from "../api/schema";
import { sameType, TEXT } from "../model/value-type";
import { builtinSignature } from "./library";

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]{0,63})\}/g;

export interface FunctionSignature {
  readonly inputs: readonly Port[];
  readonly outputs: readonly Port[];
  readonly problems: readonly string[];
  readonly templateSettings: readonly string[];
}

export interface WorkflowSignature {
  readonly inputs: readonly Port[];
  readonly outputs: readonly Port[];
}

export interface Resolver {
  readonly fn: (
    item: string,
    settings: Readonly<Record<string, JsonValue>>,
  ) => FunctionSignature | null;
  readonly workflow: (workflowId: string, version: number) => WorkflowSignature | null;
}

export type DeriveResult =
  | {
      readonly kind: "ok";
      readonly inputs: readonly Port[];
      readonly outputs: readonly Port[];
      readonly conflicts: readonly string[];
    }
  | { readonly kind: "problem"; readonly code: string; readonly message: string };

interface Draft {
  inputs: Port[];
  outputs: Port[];
  conflicts: string[];
}

export function placeholderNames(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ""))];
}

export function asPort(name: string, type: ValueType): Port {
  return { name, type, required: true, default: null };
}

function addInput(draft: Draft, name: string, type: ValueType): boolean {
  const found = draft.inputs.find((port) => port.name === name);
  if (found) {
    if (!sameType(found.type, type)) {
      draft.conflicts.push(`input ${name} is used with two different types`);
    }
    return false;
  }
  draft.inputs.push(asPort(name, type));
  return true;
}

function fromTexts(
  draft: Draft,
  texts: readonly string[],
  fixed: Readonly<Record<string, JsonValue>>,
): void {
  for (const text of texts) {
    for (const name of placeholderNames(text)) addInput(draft, name, TEXT);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const port of [...draft.inputs]) {
      const value = fixed[port.name];
      if (port.type.kind === "text" && typeof value === "string") {
        for (const name of placeholderNames(value)) grew = addInput(draft, name, TEXT) || grew;
      }
    }
  }
}

function problem(code: string, message: string): DeriveResult {
  return { kind: "problem", code, message };
}

function base(
  node: FlowNode,
  resolver: Resolver,
): { draft: Draft; texts: string[] } | DeriveResult {
  switch (node.type) {
    case "start":
      return {
        draft: {
          inputs: [],
          outputs: node.settings.inputs.map((p) => asPort(p.name, p.type)),
          conflicts: [],
        },
        texts: [],
      };
    case "end":
      return {
        draft: {
          inputs: node.settings.outputs.map((o) => asPort(o.name, o.type)),
          outputs: [],
          conflicts: [],
        },
        texts: [],
      };
    case "agent": {
      const fields = node.settings.output_fields.map((f) => asPort(f.name, f.type));
      const outputs = fields.length > 0 ? fields : [asPort("answer", TEXT)];
      return {
        draft: { inputs: [], outputs, conflicts: [] },
        texts: [node.settings.system_prompt, node.settings.user_prompt],
      };
    }
    case "human": {
      const draft: Draft = {
        inputs: [],
        outputs: node.settings.fields.map((f) => asPort(f.name, f.type)),
        conflicts: [],
      };
      for (const field of node.settings.fields) {
        if (field.prefill) addInput(draft, field.prefill, field.type);
      }
      return { draft, texts: [node.settings.message] };
    }
    case "function":
      return functionBase(node.settings.item, node.settings.settings, resolver);
    case "workflow": {
      const sig = resolver.workflow(node.settings.workflow_id, node.settings.version);
      if (!sig) {
        const { workflow_id, version } = node.settings;
        return problem(
          "unknown_workflow",
          `Workflow ${workflow_id} version ${version} was not found.`,
        );
      }
      return {
        draft: { inputs: [...sig.inputs], outputs: [...sig.outputs], conflicts: [] },
        texts: [],
      };
    }
  }
}

function functionBase(
  item: string,
  settings: Readonly<Record<string, JsonValue>>,
  resolver: Resolver,
): { draft: Draft; texts: string[] } | DeriveResult {
  const sig = builtinSignature(item, settings) ?? resolver.fn(item, settings);
  if (!sig) return problem("unknown_function", `Library item ${item} was not found.`);
  const texts = sig.templateSettings
    .map((key) => settings[key])
    .filter((value): value is string => typeof value === "string");
  return {
    draft: { inputs: [...sig.inputs], outputs: [...sig.outputs], conflicts: [...sig.problems] },
    texts,
  };
}

export function derivePorts(node: FlowNode, resolver: Resolver): DeriveResult {
  const found = base(node, resolver);
  if ("kind" in found) return found;
  fromTexts(found.draft, found.texts, node.fixed);
  return { kind: "ok", ...found.draft };
}
