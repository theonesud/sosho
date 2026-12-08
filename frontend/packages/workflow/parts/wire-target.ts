import type { AnchorRef, TargetCheck } from "../../../shell/canvas/scene";
import { KINDS } from "../model/kinds";
import { sourceName } from "../model/ports";
import type { Workflow } from "../model/schema/workflow";
import { sameType } from "../model/value-type";
import { wireKey } from "../model/workflow-ops";
import type { GraphLayout } from "../scene/layout";

function reaches(workflow: Workflow, skip: ReadonlySet<string>, start: string, goal: string) {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined || seen.has(node)) continue;
    if (node === goal) return true;
    seen.add(node);
    for (const wire of workflow.wires) {
      if (wire.from_node === node && !skip.has(wireKey(wire))) stack.push(wire.to_node);
    }
  }
  return false;
}

export function isOpenTarget(workflow: Workflow, nodeId: string): boolean {
  const node = workflow.nodes.find((other) => other.id === nodeId);
  return node !== undefined && KINDS[node.type].open;
}

export function inputNameFor(workflow: Workflow, from: AnchorRef, to: AnchorRef): string {
  return isOpenTarget(workflow, to.node) ? sourceName(from.port) : to.port;
}

function classifyOpen(
  workflow: Workflow,
  layout: GraphLayout,
  from: AnchorRef,
  to: AnchorRef,
  ignore: string | null,
): TargetCheck {
  const output = layout.nodes.get(from.node)?.outputs.find((row) => row.path === from.port);
  if (!output) return { valid: false, reason: "This port does not exist." };
  const name = sourceName(from.port);
  const taken = workflow.wires.some(
    (wire) => wire.to_node === to.node && wire.to_port === name && wireKey(wire) !== ignore,
  );
  if (taken) return { valid: false, reason: `This node already has an input named ${name}.` };
  const skip = new Set<string>();
  if (ignore !== null) skip.add(ignore);
  if (reaches(workflow, skip, to.node, from.node)) {
    return { valid: false, reason: "This wire would make a cycle." };
  }
  return { valid: true, replaces: null };
}

export function classifyTarget(
  workflow: Workflow,
  layout: GraphLayout,
  from: AnchorRef,
  to: AnchorRef,
  ignore: string | null,
): TargetCheck {
  if (from.node === to.node) {
    return { valid: false, reason: "A node cannot connect to itself." };
  }
  if (isOpenTarget(workflow, to.node)) return classifyOpen(workflow, layout, from, to, ignore);
  const output = layout.nodes.get(from.node)?.outputs.find((row) => row.path === from.port);
  const input = layout.nodes.get(to.node)?.inputs.find((row) => row.path === to.port);
  if (!output || !input) return { valid: false, reason: "This port does not exist." };
  if (!sameType(output.type, input.type)) {
    return { valid: false, reason: "The output type does not match this input." };
  }
  const existing = workflow.wires.find(
    (wire) => wire.to_node === to.node && wire.to_port === to.port && wireKey(wire) !== ignore,
  );
  const skip = new Set<string>();
  if (ignore !== null) skip.add(ignore);
  if (existing) skip.add(wireKey(existing));
  if (reaches(workflow, skip, to.node, from.node)) {
    return { valid: false, reason: "This wire would make a cycle." };
  }
  const same = existing?.from_node === from.node && existing.from_port === from.port;
  return { valid: true, replaces: existing && !same ? wireKey(existing) : null };
}
