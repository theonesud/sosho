import { KINDS, type NodeDefaults } from "./kinds";
import type { NodeType, NodeUpdate, Wire, Workflow, WorkflowNode } from "./schema/workflow";

export function wireKey(wire: Wire): string {
  return `${wire.from_node}:${wire.from_port}>${wire.to_node}:${wire.to_port}`;
}

export function nodeLabel(node: WorkflowNode): string {
  return node.title.trim() === "" ? KINDS[node.type].label : node.title;
}

export function patchNode(
  workflow: Workflow,
  nodeId: string,
  change: (node: WorkflowNode) => WorkflowNode,
): Workflow {
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => (node.id === nodeId ? change(node) : node)),
  };
}

export function addWire(workflow: Workflow, wire: Wire): Workflow {
  if (wire.from_node === wire.to_node) return workflow;
  const wires = workflow.wires.filter(
    (other) => !(other.to_node === wire.to_node && other.to_port === wire.to_port),
  );
  const nodes = workflow.nodes.map((node) => {
    if (node.id !== wire.to_node || !(wire.to_port in node.fixed)) return node;
    const fixed = Object.fromEntries(
      Object.entries(node.fixed).filter(([name]) => name !== wire.to_port),
    );
    return { ...node, fixed };
  });
  return { ...workflow, nodes, wires: [...wires, wire] };
}

export function removeWire(workflow: Workflow, wireId: string): Workflow {
  return { ...workflow, wires: workflow.wires.filter((wire) => wireKey(wire) !== wireId) };
}

export function removeNode(workflow: Workflow, nodeId: string): Workflow {
  return {
    ...workflow,
    nodes: workflow.nodes.filter((node) => node.id !== nodeId),
    wires: workflow.wires.filter((wire) => wire.from_node !== nodeId && wire.to_node !== nodeId),
  };
}

function titleFor(type: NodeType, workflow: Workflow): string {
  const taken = new Set(workflow.nodes.map((node) => nodeLabel(node).trim().toLowerCase()));
  const label = KINDS[type].label;
  let count = 1;
  while (taken.has((count === 1 ? label : `${label} ${count}`).toLowerCase())) count += 1;
  return count === 1 ? label : `${label} ${count}`;
}

export function newNode(
  type: NodeType,
  workflow: Workflow,
  id: string,
  defaults: NodeDefaults,
): WorkflowNode {
  return KINDS[type].make({ id, title: titleFor(type, workflow), fixed: {} }, defaults);
}

export function seedWorkflow(workflowId: string): Workflow {
  const defaults: NodeDefaults = { role: "", functionItem: "", functionSettings: {} };
  const empty: Workflow = { id: workflowId, nodes: [], wires: [] };
  const start = newNode("start", empty, "start", defaults);
  const end = newNode("end", { ...empty, nodes: [start] }, "end", defaults);
  return { id: workflowId, nodes: [start, end], wires: [] };
}

export function pendingUpdate(node: WorkflowNode, update: NodeUpdate | undefined): number | null {
  if (node.type !== "workflow" || !update?.update_available) return null;
  const latest = update.latest_version;
  const same = update.workflow_id === node.settings.workflow_id;
  const pinned = node.settings.version;
  return same && latest !== null && pinned !== null && latest > pinned ? latest : null;
}

export function switchVersion(node: WorkflowNode, version: number): WorkflowNode {
  return node.type === "workflow" ? { ...node, settings: { ...node.settings, version } } : node;
}

export function withPathId<N extends WorkflowNode>(node: N, path: string): N {
  return { ...node, id: path };
}
