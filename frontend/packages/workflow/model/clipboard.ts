import { z } from "zod";
import type { Point } from "../../../shell/canvas/scene";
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
  positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
});

export type Where = ReadonlyMap<string, Point>;

export interface Pasted {
  readonly workflow: Workflow;
  readonly ids: readonly string[];
  readonly positions: Where;
}

export function copyText(workflow: Workflow, ids: readonly string[], where?: Where): string {
  const chosen = new Set(ids);
  const nodes = workflow.nodes.filter((node) => chosen.has(node.id));
  const wires = workflow.wires.filter((w) => chosen.has(w.from_node) && chosen.has(w.to_node));
  const positions: Record<string, Point> = {};
  for (const node of nodes) {
    const at = where?.get(node.id);
    if (at) positions[node.id] = { x: at.x, y: at.y };
  }
  const base = { mark: MARK, nodes, wires };
  return JSON.stringify(Object.keys(positions).length > 0 ? { ...base, positions } : base);
}

function placed(
  copied: Readonly<Record<string, Point>> | undefined,
  renamed: ReadonlyMap<string, string>,
  at: Point | undefined,
): Where {
  const found: [string, Point][] = [];
  for (const [old, id] of renamed) {
    const point = copied?.[old];
    if (point) found.push([id, point]);
  }
  if (!at || found.length === 0) return new Map();
  const left = Math.min(...found.map(([, point]) => point.x));
  const top = Math.min(...found.map(([, point]) => point.y));
  return new Map(
    found.map(([id, point]): [string, Point] => [
      id,
      { x: at.x + point.x - left, y: at.y + point.y - top },
    ]),
  );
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

export function pasteInto(
  workflow: Workflow,
  text: string,
  newId: () => string,
  at?: Point,
): Pasted | null {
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
    positions: placed(parsed.data.positions, renamed, at),
  };
}

export function duplicateIn(
  workflow: Workflow,
  ids: readonly string[],
  newId: () => string,
  where?: Where,
  at?: Point,
) {
  return pasteInto(workflow, copyText(workflow, ids, where), newId, at);
}

export function hasNodes(text: string | null): boolean {
  if (text === null) return false;
  try {
    return clipSchema.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}
