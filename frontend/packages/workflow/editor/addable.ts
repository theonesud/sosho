import { NODE_TYPES } from "../model/kinds";
import type { NodeType, Workflow } from "../model/schema/workflow";

const SINGLE: readonly NodeType[] = ["start", "end"];

export function addableTypes(workflow: Pick<Workflow, "nodes">): readonly NodeType[] {
  const present = new Set(workflow.nodes.map((node) => node.type));
  return NODE_TYPES.filter((type) => !(SINGLE.includes(type) && present.has(type)));
}
