import { useMemo, useSyncExternalStore } from "react";
import { defaultStorage, type KeyValueStore } from "../../../shell/lib/storage";
import { CLIPBOARD_KEY, hasNodes } from "../model/clipboard";

const listeners = new Set<() => void>();

export function readBuffer(storage: KeyValueStore | null = defaultStorage()): string | null {
  try {
    return storage?.getItem(CLIPBOARD_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeBuffer(text: string, storage: KeyValueStore | null = defaultStorage()): void {
  try {
    storage?.setItem(CLIPBOARD_KEY, text);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CLIPBOARD_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useClipboardBuffer(): boolean {
  const text = useSyncExternalStore(subscribe, () => readBuffer());
  return useMemo(() => hasNodes(text), [text]);
}
