import { useMemo } from "react";
import type { Catalog, WorkflowDraft } from "../api/schema";
import { nodeDisplayName } from "../display";
import { mergeProblems, workflowProblems } from "../form/node-problems";
import { blockMessage, type FieldProblems } from "../state/field-problems";

interface ProblemGate {
  readonly problems: FieldProblems;
  readonly blocked: string | null;
  readonly firstNodeId: string | null;
}

export function problemGate(
  workflow: WorkflowDraft,
  local: FieldProblems,
  catalog: Catalog | null,
): ProblemGate {
  const problems = mergeProblems(local, workflowProblems(workflow, catalog));
  const flagged = workflow.nodes.filter((node) => problems.has(node.id));
  return {
    problems,
    blocked: blockMessage(problems, flagged.map(nodeDisplayName)),
    firstNodeId: flagged[0]?.id ?? null,
  };
}

export function useProblemGate(
  workflow: WorkflowDraft,
  local: FieldProblems,
  catalog: Catalog | null,
): ProblemGate {
  return useMemo(() => problemGate(workflow, local, catalog), [workflow, local, catalog]);
}
