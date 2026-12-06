import { z } from "zod";
import {
  nodeSchema,
  type Wire,
  type Workflow,
  type WorkflowNode,
  wireSchema,
} from "./schema/workflow";

export const CLIPBOARD_KEY = "sosho.clipboard";
const MARK = "sosho-workflow-nodes";
const UNIQUE: readonly WorkflowNode["type"][] = ["start", "end"];

const clipSchema = z.object({
  mark: z.literal(MARK),
  nodes: z.array(nodeSchema),
  wires: z.array(wireSchema),
});

export interface Pasted {
  readonly workflow: Workflow;
  readonly ids: readonly string[];
}

export function copyText(workflow: Workflow, ids: readonly string[]): string {
  const chosen = new Set(ids);
  const nodes = workflow.nodes.filter((node) => chosen.has(node.id));
  const wires = workflow.wires.filter((w) => chosen.has(w.from_node) && chosen.has(w.to_node));
  return JSON.stringify({ mark: MARK, nodes, wires });
}

function allowed(
  workflow: Workflow,
  node: WorkflowNode,
  taken: Set<WorkflowNode["type"]>,
): boolean {
  if (!UNIQUE.includes(node.type)) return true;
  if (taken.has(node.type) || workflow.nodes.some((other) => other.type === node.type)) {
    return false;
  }
  taken.add(node.type);
  return true;
}

function parsedClip(text: string) {
  try {
    const parsed = clipSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function skippedTypes(workflow: Workflow, text: string): readonly WorkflowNode["type"][] {
  const clip = parsedClip(text);
  if (!clip) return [];
  const taken = new Set<WorkflowNode["type"]>();
  return clip.nodes.filter((node) => !allowed(workflow, node, taken)).map((node) => node.type);
}

export function pasteInto(workflow: Workflow, text: string, newId: () => string): Pasted | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = clipSchema.safeParse(raw);
  if (!parsed.success) return null;
  const taken = new Set<WorkflowNode["type"]>();
  const kept = parsed.data.nodes.filter((node) => allowed(workflow, node, taken));
  if (kept.length === 0) return null;
  const renamed = new Map(kept.map((node) => [node.id, newId()]));
  const nodes = kept.map(
    (node): WorkflowNode => ({ ...node, id: renamed.get(node.id) ?? node.id }),
  );
  const wires = parsed.data.wires.flatMap((wire): Wire[] => {
    const from = renamed.get(wire.from_node);
    const to = renamed.get(wire.to_node);
    return from && to ? [{ ...wire, from_node: from, to_node: to }] : [];
  });
  return {
    workflow: {
      ...workflow,
      nodes: [...workflow.nodes, ...nodes],
      wires: [...workflow.wires, ...wires],
    },
    ids: nodes.map((node) => node.id),
  };
}

export function duplicateIn(workflow: Workflow, ids: readonly string[], newId: () => string) {
  return pasteInto(workflow, copyText(workflow, ids), newId);
}

export function hasNodes(text: string | null): boolean {
  if (text === null) return false;
  try {
    return clipSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}
