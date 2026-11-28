import type { Node } from "./api/schema";
import { triggerLabel } from "./form/trigger-model";
import { kindMeta } from "./meta";

export function nodeDisplayName(node: Node): string {
  if (node.kind === "trigger") return triggerLabel(node);
  const name = node.name?.trim();
  return name ? name : `Untitled ${kindMeta[node.kind].label} node`;
}

export function workflowDisplayName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : "Deleted workflow";
}

export function nodeNameIn(nodes: readonly Node[], id: string): string {
  const found = nodes.find((node) => node.id === id);
  return found === undefined ? "Deleted node" : nodeDisplayName(found);
}
