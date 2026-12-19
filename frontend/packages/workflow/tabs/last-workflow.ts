import { defaultStorage, STORAGE_PREFIX, type Store } from "../../../shell/lib/storage";

export const LAST_WORKFLOW_KEY = `${STORAGE_PREFIX}workflow.last`;

export function readLastWorkflow(storage: Store = defaultStorage()): string | null {
  try {
    return storage?.getItem(LAST_WORKFLOW_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeLastWorkflow(id: string, storage: Store = defaultStorage()): void {
  try {
    storage?.setItem(LAST_WORKFLOW_KEY, id);
  } catch {
    return;
  }
}
