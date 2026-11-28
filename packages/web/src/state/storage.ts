import { z } from "zod";
import type { JsonObject } from "../api/schema";
import { isJsonObject, workflowDraft } from "../api/schema";

export const KEY_PREFIX = "sosho.";
const DRAFT_PREFIX = `${KEY_PREFIX}draft.`;
const RUN_INPUT_PREFIX = `${KEY_PREFIX}run-input.`;
const RUN_PREFIX = `${KEY_PREFIX}run-sent.`;
export const CLIPBOARD_KEY = `${KEY_PREFIX}clipboard`;
export const PANEL_KEY = `${KEY_PREFIX}panel.collapsed.v2`;
export const MUTE_KEY = `${KEY_PREFIX}mute`;
export const SENT_INDEX_KEY = `${KEY_PREFIX}run-sent-index`;
export const MAX_SENT_RUNS = 100;
export const DEFAULT_INPUT = "{}";

export const draftKey = (workflowId: string, baseVersion: number | null): string =>
  `${DRAFT_PREFIX}${workflowId}.v${baseVersion ?? 0}`;

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type Store = KeyValueStore | null;

export type StorageResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

const OK: StorageResult = { ok: true };

const storedDraft = z.strictObject({
  workflowId: z.string(),
  baseVersion: z.number().nullable(),
  workflow: workflowDraft,
});
export type StoredDraft = z.infer<typeof storedDraft>;

export function defaultStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function attempt(task: () => void): StorageResult {
  try {
    task();
    return OK;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Browser storage failed: ${reason}.` };
  }
}

export function saveDraft(draft: StoredDraft, storage: Store = defaultStorage()): StorageResult {
  const name = draftKey(draft.workflowId, draft.baseVersion);
  return attempt(() => storage?.setItem(name, JSON.stringify(draft)));
}

export function loadDraft(
  workflowId: string,
  baseVersion: number | null,
  storage: Store = defaultStorage(),
): StoredDraft | null {
  try {
    const raw = storage?.getItem(draftKey(workflowId, baseVersion));
    if (!raw) return null;
    const parsed = storedDraft.safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.workflowId === workflowId ? parsed.data : null;
  } catch {
    return null;
  }
}

export function clearDraft(
  workflowId: string,
  baseVersion: number | null,
  storage: Store = defaultStorage(),
): StorageResult {
  return attempt(() => storage?.removeItem(draftKey(workflowId, baseVersion)));
}

function namesWithPrefix(storage: KeyValueStore, prefix: string): readonly string[] {
  const names: string[] = [];
  for (let at = 0; at < storage.length; at += 1) {
    const name = storage.key(at);
    if (name?.startsWith(prefix)) names.push(name);
  }
  return names;
}

export function forgetWorkflow(
  workflowId: string,
  storage: Store = defaultStorage(),
): StorageResult {
  return attempt(() => {
    if (storage === null) return;
    for (const name of namesWithPrefix(storage, `${DRAFT_PREFIX}${workflowId}.v`)) {
      storage.removeItem(name);
    }
    storage.removeItem(RUN_INPUT_PREFIX + workflowId);
  });
}

export function loadRunInput(workflowId: string, storage: Store = defaultStorage()): string {
  try {
    return storage?.getItem(RUN_INPUT_PREFIX + workflowId) ?? DEFAULT_INPUT;
  } catch {
    return DEFAULT_INPUT;
  }
}

export function saveRunInput(
  workflowId: string,
  text: string,
  storage: Store = defaultStorage(),
): StorageResult {
  return attempt(() => storage?.setItem(RUN_INPUT_PREFIX + workflowId, text));
}

const sentIndex = z.array(z.string());

function readIndex(storage: KeyValueStore): readonly string[] {
  try {
    const parsed = sentIndex.safeParse(JSON.parse(storage.getItem(SENT_INDEX_KEY) ?? "[]"));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function rememberSentInput(
  runId: string,
  value: JsonObject,
  storage: Store = defaultStorage(),
): StorageResult {
  return attempt(() => {
    if (storage === null) return;
    const next = [...readIndex(storage).filter((id) => id !== runId), runId];
    for (const old of next.slice(0, -MAX_SENT_RUNS)) storage.removeItem(RUN_PREFIX + old);
    storage.setItem(RUN_PREFIX + runId, JSON.stringify(value));
    storage.setItem(SENT_INDEX_KEY, JSON.stringify(next.slice(-MAX_SENT_RUNS)));
  });
}

export function sentInput(runId: string, storage: Store = defaultStorage()): JsonObject | null {
  try {
    const raw = storage?.getItem(RUN_PREFIX + runId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isJsonObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export const isMuted = (storage: Store = defaultStorage()): boolean => {
  try {
    return storage?.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

export function setMuted(muted: boolean, storage: Store = defaultStorage()): StorageResult {
  return attempt(() => storage?.setItem(MUTE_KEY, muted ? "1" : "0"));
}
