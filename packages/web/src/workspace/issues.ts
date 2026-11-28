import { ApiError, isNotFound } from "../api/client";
import type { Issue, WorkflowDraft } from "../api/schema";
import { MAX_NAME } from "../state/graph";

export type IssueState =
  | { readonly kind: "unchecked" }
  | {
      readonly kind: "checked" | "refused";
      readonly workflowId: string;
      readonly fingerprint: string;
      readonly issues: readonly Issue[];
    };

export const UNCHECKED: IssueState = { kind: "unchecked" };

export const fingerprintOf = (draft: WorkflowDraft): string => JSON.stringify(draft);

export const checkedState = (
  workflowId: string,
  fingerprint: string,
  issues: readonly Issue[],
): IssueState => ({ kind: "checked", workflowId, fingerprint, issues });

export const refusedState = (
  workflowId: string,
  fingerprint: string,
  issues: readonly Issue[],
): IssueState => ({ kind: "refused", workflowId, fingerprint, issues });

function matching(
  state: IssueState,
  workflowId: string | null,
  fingerprint: string,
): readonly Issue[] | null {
  if (state.kind === "unchecked") return null;
  const same = state.workflowId === workflowId && state.fingerprint === fingerprint;
  return same ? state.issues : null;
}

export function shownIssues(
  checked: IssueState,
  refused: IssueState,
  workflowId: string | null,
  fingerprint: string,
): readonly Issue[] {
  return (
    matching(checked, workflowId, fingerprint) ?? matching(refused, workflowId, fingerprint) ?? []
  );
}

export type SaveOutcome =
  | { readonly kind: "conflict"; readonly currentVersion: number | null }
  | { readonly kind: "refused"; readonly issues: readonly Issue[]; readonly message: string | null }
  | { readonly kind: "failed"; readonly message: string };

export function saveOutcome(error: unknown): SaveOutcome {
  if (error instanceof ApiError && error.kind === "conflict") {
    return { kind: "conflict", currentVersion: error.currentVersion };
  }
  if (error instanceof ApiError && error.kind === "validation") {
    const message = error.issues.length === 0 ? error.message : null;
    return { kind: "refused", issues: error.issues, message };
  }
  return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
}

export function createRequest(id: string, name: string, draft: WorkflowDraft) {
  return { id, name, draft: { ...draft, name: name.slice(0, MAX_NAME) } };
}

export interface Conflict {
  readonly currentVersion: number | null;
}

export function conflictText(conflict: Conflict): string {
  const newer =
    conflict.currentVersion === null ? "A newer version" : `Version ${conflict.currentVersion}`;
  return `${newer} exists. Your edits are not saved. Reload the latest version to continue. This discards your edits.`;
}

export interface LoadFailure {
  readonly missing: boolean;
  readonly message: string | null;
}

export function loadFailure(...errors: readonly (Error | null)[]): LoadFailure {
  const failed = errors.find((error) => error !== null) ?? null;
  const missing = errors.some((error) => isNotFound(error));
  return { missing, message: missing || failed === null ? null : failed.message };
}
