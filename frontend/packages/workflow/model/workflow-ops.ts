import { derivePorts, type Resolver } from "./derive/derive";
import type { JsonValue } from "./schema/json";
import type { NodeType, NodeUpdate, Wire, Workflow, WorkflowNode } from "./schema/workflow";

export const NODE_TYPE_LABELS: Readonly<Record<NodeType, string>> = {
  start: "Start",
  end: "End",
  agent: "Agent",
  function: "Function",
  human: "Human",
  workflow: "Workflow",
};

export function wireKey(wire: Wire): string {
  return `${wire.from_node}:${wire.from_port}>${wire.to_node}:${wire.to_port}`;
}

export function nodeLabel(node: WorkflowNode): string {
  return node.title.trim() === "" ? NODE_TYPE_LABELS[node.type] : node.title;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function syncPorts(workflow: Workflow, resolver: Resolver): Workflow {
  let changed = false;
  const nodes = workflow.nodes.map((node): WorkflowNode => {
    const derived = derivePorts(node, resolver);
    if (derived.kind !== "ok") return node;
    const names = new Set(derived.inputs.map((port) => port.name));
    const fixed = Object.fromEntries(
      Object.entries(node.fixed).filter(([name]) => names.has(name)),
    );
    if (
      sameJson(node.inputs, derived.inputs) &&
      sameJson(node.outputs, derived.outputs) &&
      sameJson(node.fixed, fixed)
    ) {
      return node;
    }
    changed = true;
    return { ...node, inputs: [...derived.inputs], outputs: [...derived.outputs], fixed };
  });
  return changed ? { ...workflow, nodes } : workflow;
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

export interface NodeDefaults {
  readonly role: string;
  readonly functionItem: string;
  readonly functionSettings: Readonly<Record<string, JsonValue>>;
}

function titleFor(type: NodeType, workflow: Workflow): string {
  const count = workflow.nodes.filter((node) => node.type === type).length;
  return count === 0 ? NODE_TYPE_LABELS[type] : `${NODE_TYPE_LABELS[type]} ${count + 1}`;
}

export function newNode(
  type: NodeType,
  workflow: Workflow,
  id: string,
  defaults: NodeDefaults,
): WorkflowNode {
  const base = { id, title: titleFor(type, workflow), inputs: [], outputs: [], fixed: {} };
  switch (type) {
    case "start":
      return { ...base, type, settings: { inputs: [], method: { kind: "manual" } } };
    case "end":
      return { ...base, type, settings: { outputs: [] } };
    case "agent":
      return {
        ...base,
        type,
        settings: {
          role: defaults.role,
          system_prompt: "",
          prompt_base: null,
          user_prompt: "",
          skills: [],
          tools: [],
          output_fields: [],
        },
      };
    case "function":
      return {
        ...base,
        type,
        settings: { item: defaults.functionItem, settings: { ...defaults.functionSettings } },
      };
    case "human":
      return { ...base, type, settings: { message: "", fields: [], allow_reject: false } };
    case "workflow":
      return { ...base, type, settings: { workflow_id: "", version: 0 } };
  }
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
  return same && latest !== null && latest > node.settings.version ? latest : null;
}

export function switchVersion(node: WorkflowNode, version: number): WorkflowNode {
  return node.type === "workflow" ? { ...node, settings: { ...node.settings, version } } : node;
}

export function withPathId(node: WorkflowNode, path: string): WorkflowNode {
  return { ...node, id: path };
}
