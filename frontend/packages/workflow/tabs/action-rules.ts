import { ApiError } from "../../../shell/api/http";
import { messageOf } from "../../../shell/lib/message-of";
import type { Route } from "../model/route";
import type { Workflow, WorkflowSummary } from "../model/schema/workflow";
import { ACTIVE_RUN_TEXT, freeIds, latestOfList, nextAfterDelete } from "./ids";

export const NO_FREE_NAME_TEXT = "No free name was found for this workflow.";
export const NO_WORKFLOW_TEXT = "No workflow is open.";

export function deleteFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return ACTIVE_RUN_TEXT;
  return messageOf(error);
}

export async function createFree<T>(
  base: string,
  name: string,
  taken: ReadonlySet<string>,
  make: (id: string, name: string) => Promise<T>,
): Promise<T> {
  for (const id of freeIds(base, taken)) {
    try {
      return await make(id, name);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
    }
  }
  throw new Error(NO_FREE_NAME_TEXT);
}

export const takenIds = (summaries: readonly WorkflowSummary[]): Set<string> =>
  new Set(summaries.map((item) => item.id));

export const withId = (workflow: Workflow, id: string): Workflow => ({ ...workflow, id });

export function createdRoute(id: string, imported: boolean): Route {
  return { kind: "workflow", id, version: imported ? 1 : null, runId: null, node: null };
}

export function routeAfterDelete(summaries: readonly WorkflowSummary[], id: string): Route {
  const next = nextAfterDelete(summaries, id);
  return next
    ? { kind: "workflow", id: next, version: null, runId: null, node: null }
    : { kind: "home", runId: null };
}

export interface CreateSteps {
  readonly content: (() => Promise<Workflow>) | null;
  readonly make: (id: string, name: string) => Promise<{ readonly id: string }>;
  readonly save: (id: string, workflow: Workflow) => Promise<unknown>;
}

export async function runCreate(
  base: string,
  name: string,
  taken: ReadonlySet<string>,
  steps: CreateSteps,
): Promise<Route> {
  const workflow = steps.content === null ? null : await steps.content();
  const made = await createFree(base, name, taken, steps.make);
  if (workflow !== null) await steps.save(made.id, withId(workflow, made.id));
  return createdRoute(made.id, workflow !== null);
}

export interface MissingInput {
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly items: readonly WorkflowSummary[] | null;
  readonly loading: boolean;
}

export function isWorkflowMissing({ workflowId, runId, items, loading }: MissingInput): boolean {
  if (workflowId === null || runId !== null || items === null || loading) return false;
  return !items.some((item) => item.id === workflowId);
}

export function listWithout(
  summaries: readonly WorkflowSummary[],
  gone: readonly string[],
): readonly WorkflowSummary[] {
  return summaries.filter((item) => !gone.includes(item.id));
}

export function coldRedirectTarget(
  cold: boolean,
  kind: Route["kind"],
  items: readonly WorkflowSummary[] | null,
): string | null {
  if (!cold || kind !== "home" || items === null) return null;
  return latestOfList(items);
}
