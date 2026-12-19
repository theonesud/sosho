import type { WorkflowSummary } from "../model/schema/workflow";
import type { RunRow } from "./run-list";

export const RUNS_SHOWN = 10;

export function filterWorkflows(
  items: readonly WorkflowSummary[],
  query: string,
): readonly WorkflowSummary[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return items;
  return items.filter((item) => item.name.toLowerCase().includes(needle));
}

const isLive = (row: RunRow): boolean => row.status === "running" || row.status === "waiting";

export function runningRows(rows: readonly RunRow[]): readonly RunRow[] {
  const rank = (row: RunRow) => (row.status === "waiting" ? 0 : 1);
  return rows
    .filter(isLive)
    .sort((a, b) => rank(a) - rank(b) || Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function runsOfWorkflow(rows: readonly RunRow[], workflowId: string): readonly RunRow[] {
  return rows
    .filter((row) => row.workflowId === workflowId)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function visibleRuns(rows: readonly RunRow[], shown: number): readonly RunRow[] {
  return rows.slice(0, shown);
}
