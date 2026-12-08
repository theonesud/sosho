import {
  type DerivedPorts,
  type Workflow,
  type WorkflowNode,
  workflowSchema,
} from "./schema/workflow";

export type PortedNode = WorkflowNode & DerivedPorts;

export interface PortedWorkflow extends Omit<Workflow, "nodes"> {
  readonly nodes: PortedNode[];
}

const NO_PORTS: DerivedPorts = { inputs: [], outputs: [] };

export function withPorts(
  workflow: Workflow,
  derived: Readonly<Record<string, DerivedPorts>>,
): PortedWorkflow {
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, ...(derived[node.id] ?? NO_PORTS) })),
  };
}

export function draftOf(workflow: Workflow): Workflow {
  return { ...workflowSchema.parse(workflow), schema: 2 };
}
