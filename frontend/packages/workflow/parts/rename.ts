import { ApiError } from "../../../shell/api/http";
import { workflowProblems } from "../api/client";
import type { Workflow } from "../model/schema/workflow";

export const RENAME_STALE = "The workflow changed while the name was saved. Try again.";

export function shapedLike(current: Workflow, renamed: Workflow): Workflow {
  return {
    ...(current.schema === undefined ? {} : { schema: current.schema }),
    id: renamed.id,
    nodes: renamed.nodes,
    wires: renamed.wires,
  };
}

export function renameFailure(error: unknown): string {
  if (error instanceof ApiError) return workflowProblems(error)[0]?.message ?? error.message;
  return error instanceof Error ? error.message : "The name was not saved.";
}
