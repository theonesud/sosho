import { ApiError, workflowProblems } from "../api/client";
import type { SaveResponse, Workflow } from "../model/schema/workflow";
import type { EditorAction, EditorState } from "../parts/editor-state";

export const REFUSED_TEXT = "The workflow was not saved. The backend refused its settings.";

export interface SaveRequest {
  readonly id: string;
  readonly workflow: Workflow;
  readonly baseVersion: number;
}

export type SaveResult =
  | { readonly kind: "saved"; readonly version: number }
  | { readonly kind: "not-saved" };

export function saveRequestOf(state: EditorState): SaveRequest {
  return { id: state.workflow.id, workflow: state.workflow, baseVersion: state.baseVersion };
}

export function savedAction(response: SaveResponse, request: SaveRequest): EditorAction {
  return { type: "saved", response, workflow: request.workflow };
}

export function failureAction(error: unknown): EditorAction {
  if (error instanceof ApiError && error.code === "version_conflict") return { type: "conflict" };
  if (error instanceof ApiError && error.code === "workflow_invalid") {
    return { type: "refused", problems: workflowProblems(error), message: REFUSED_TEXT };
  }
  const message = error instanceof Error ? error.message : "The save failed.";
  return { type: "failed", message };
}

export async function runSave(
  state: EditorState,
  send: (request: SaveRequest) => Promise<SaveResponse>,
  dispatch: (action: EditorAction) => void,
): Promise<SaveResult> {
  dispatch({ type: "saving" });
  const request = saveRequestOf(state);
  try {
    const response = await send(request);
    dispatch(savedAction(response, request));
    return { kind: "saved", version: response.version };
  } catch (error) {
    dispatch(failureAction(error));
    return { kind: "not-saved" };
  }
}

export function versionToOpen(latest: number, wanted: number | null): number {
  return wanted !== null && wanted <= latest ? wanted : latest;
}

export function loadFailureText(error: unknown): string {
  return error instanceof Error ? error.message : "The workflow did not load.";
}
