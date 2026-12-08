import { KINDS } from "../model/kinds";
import type { PortedNode } from "../model/ports";
import type { WorkflowNode } from "../model/schema/workflow";
import type { Attempt } from "../parts/run-state";
import { LINE_HEIGHT, previewShape, valueText } from "../parts/values";
import type { NodeShape } from "../scene/layout";

export const LIVE_HEIGHT = 5 * LINE_HEIGHT + 12;
export const ASK_HEIGHT = 40;

export type LeadBlock =
  | { readonly kind: "error"; readonly text: string }
  | { readonly kind: "live" }
  | { readonly kind: "ask" };

export function expandKey(nodeId: string, part: string): string {
  return `${nodeId}:${part}`;
}

export function leadBlock(node: WorkflowNode, attempt: Attempt | undefined): LeadBlock | null {
  if (!attempt) return null;
  const lead = KINDS[node.type].lead;
  if (lead && attempt.status === lead.status) {
    return lead.kind === "ask" ? { kind: "ask" } : { kind: "live" };
  }
  if (attempt.error !== null && attempt.status !== "running" && attempt.status !== "done") {
    return { kind: "error", text: attempt.error };
  }
  return null;
}

function leadHeight(block: LeadBlock | null, nodeId: string, expanded: ReadonlySet<string>) {
  if (block === null) return 0;
  if (block.kind === "live") return LIVE_HEIGHT;
  if (block.kind === "ask") return ASK_HEIGHT;
  return previewShape(block.text, expanded.has(expandKey(nodeId, "error"))).height;
}

export function shapeOf(
  node: PortedNode,
  attempt: Attempt | undefined,
  expanded: ReadonlySet<string>,
): NodeShape {
  const extra = new Map<string, number>();
  if (attempt?.status === "done") {
    for (const port of node.outputs) {
      const value = attempt.outputs[port.name];
      if (value === undefined) continue;
      const open = expanded.has(expandKey(node.id, port.name));
      extra.set(port.name, previewShape(valueText(value), open).height + 4);
    }
  }
  return { lead: leadHeight(leadBlock(node, attempt), node.id, expanded), outputExtra: extra };
}
