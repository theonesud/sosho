import { KINDS } from "./kinds";
import {
  type DerivedPorts,
  type Port,
  type Wire,
  type Workflow,
  type WorkflowNode,
  workflowSchema,
} from "./schema/workflow";
import { fieldTypeOf } from "./value-type";

export type PortedNode = WorkflowNode & DerivedPorts;

export interface PortedWorkflow extends Omit<Workflow, "nodes"> {
  readonly nodes: PortedNode[];
}

const NO_PORTS: DerivedPorts = { inputs: [], outputs: [] };

export function sourceName(fromPort: string): string {
  return fromPort.slice(fromPort.lastIndexOf(".") + 1);
}

function wiredInput(wire: Wire, derived: Readonly<Record<string, DerivedPorts>>): Port | null {
  const head = wire.from_port.split(".")[0];
  const output = derived[wire.from_node]?.outputs.find((port) => port.name === head);
  const type = output ? fieldTypeOf(output.type, wire.from_port) : null;
  return type ? { name: wire.to_port, type, default: null } : null;
}

function shownPorts(
  node: WorkflowNode,
  derived: Readonly<Record<string, DerivedPorts>>,
  wires: readonly Wire[],
): DerivedPorts {
  const found = derived[node.id] ?? NO_PORTS;
  const kind = KINDS[node.type];
  if (!kind.open) return found;
  const inputs = [...found.inputs];
  for (const wire of wires) {
    if (wire.to_node !== node.id || inputs.some((port) => port.name === wire.to_port)) continue;
    const added = wiredInput(wire, derived);
    if (added) inputs.push(added);
  }
  return { inputs, outputs: kind.showsOutputs ? found.outputs : [] };
}

export function withPorts(
  workflow: Workflow,
  derived: Readonly<Record<string, DerivedPorts>>,
): PortedWorkflow {
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({
      ...node,
      ...shownPorts(node, derived, workflow.wires),
    })),
  };
}

export function draftOf(workflow: Workflow): Workflow {
  return { ...workflowSchema.parse(workflow), schema: 3 };
}
