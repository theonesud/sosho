import type { PortedWorkflow } from "../model/ports";
import type { Workflow } from "../model/schema/workflow";

export interface SubRef {
  readonly workflowId: string;
  readonly version: number | null;
}

export type Resolve = (workflowId: string, version: number | null) => PortedWorkflow | undefined;

export function subKey(workflowId: string, version: number | null): string {
  return `${workflowId}@${version ?? "latest"}`;
}

export function missingRefs(workflow: Workflow, resolve: Resolve, depth = 0): readonly SubRef[] {
  if (depth > 8) return [];
  const found = new Map<string, SubRef>();
  for (const node of workflow.nodes) {
    if (node.type !== "workflow") continue;
    const { workflow_id: workflowId, version } = node.settings;
    if (workflowId === "" || (version !== null && version <= 0)) continue;
    const inner = resolve(workflowId, version);
    if (inner === undefined) {
      found.set(subKey(workflowId, version), { workflowId, version });
      continue;
    }
    for (const ref of missingRefs(inner, resolve, depth + 1)) {
      found.set(subKey(ref.workflowId, ref.version), ref);
    }
  }
  return [...found.values()];
}
