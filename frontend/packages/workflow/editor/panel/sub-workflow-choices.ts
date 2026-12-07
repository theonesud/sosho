import type { WorkflowSummary } from "../../model/schema/workflow";

export function subWorkflowChoices(
  workflows: readonly WorkflowSummary[],
  ownId: string,
): readonly WorkflowSummary[] {
  return workflows.filter((entry) => entry.id !== ownId && entry.latest_version !== null);
}

export function freshWorkflows(
  loaded: readonly WorkflowSummary[],
  fetched: readonly WorkflowSummary[] | null,
): readonly WorkflowSummary[] {
  return fetched ?? loaded;
}
