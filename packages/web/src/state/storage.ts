import type { JsonObject, WorkflowDraft } from "../api/schema";
import { isJsonObject, isRecord, isWorkflowDraft } from "../api/schema";

const DRAFT_PREFIX = "sosho.draft.";

export const draftKey = (workflowId: string, baseVersion: number | null): string =>
  `${DRAFT_PREFIX}${workflowId}.v${baseVersion ?? 0}`;

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface StoredDraft {
  readonly baseVersion: number | null;
  readonly workflow: WorkflowDraft;
}

export function defaultStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function saveDraft(
  workflowId: string,
  draft: StoredDraft,
  storage: KeyValueStore | null = defaultStorage(),
): void {
  try {
    storage?.setItem(draftKey(workflowId, draft.baseVersion), JSON.stringify(draft));
  } catch {
    return;
  }
}

export function loadDraft(
  workflowId: string,
  baseVersion: number | null,
  storage: KeyValueStore | null = defaultStorage(),
): StoredDraft | null {
  let raw: string | null | undefined;
  try {
    raw = storage?.getItem(draftKey(workflowId, baseVersion));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isWorkflowDraft(parsed.workflow)) return null;
    const version = parsed.baseVersion;
    return {
      baseVersion: typeof version === "number" ? version : null,
      workflow: parsed.workflow,
    };
  } catch {
    return null;
  }
}

export function clearDraft(
  workflowId: string,
  baseVersion: number | null,
  storage: KeyValueStore | null = defaultStorage(),
): void {
  try {
    storage?.removeItem(draftKey(workflowId, baseVersion));
  } catch {
    return;
  }
}

const RUN_INPUT_PREFIX = "sosho.run-input.";
const RUN_PREFIX = "sosho.run-sent.";
export const DEFAULT_INPUT = "{}";

export function loadRunInput(
  workflowId: string,
  storage: KeyValueStore | null = defaultStorage(),
): string {
  try {
    return storage?.getItem(RUN_INPUT_PREFIX + workflowId) ?? DEFAULT_INPUT;
  } catch {
    return DEFAULT_INPUT;
  }
}

export function saveRunInput(
  workflowId: string,
  text: string,
  storage: KeyValueStore | null = defaultStorage(),
): void {
  try {
    storage?.setItem(RUN_INPUT_PREFIX + workflowId, text);
  } catch {
    return;
  }
}

export function rememberSentInput(
  runId: string,
  value: JsonObject,
  storage: KeyValueStore | null = defaultStorage(),
): void {
  try {
    storage?.setItem(RUN_PREFIX + runId, JSON.stringify(value));
  } catch {
    return;
  }
}

export function sentInput(
  runId: string,
  storage: KeyValueStore | null = defaultStorage(),
): JsonObject | null {
  try {
    const raw = storage?.getItem(RUN_PREFIX + runId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isJsonObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const MUTE_KEY = "sosho.mute";

export const isMuted = (): boolean => {
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

export function setMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    return;
  }
}
