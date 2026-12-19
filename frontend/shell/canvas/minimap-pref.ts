import { useSyncExternalStore } from "react";
import { defaultStorage, readFlag, STORAGE_PREFIX, type Store, writeFlag } from "../lib/storage";

export const MINIMAP_KEY = `${STORAGE_PREFIX}canvas.minimap`;

export const readMinimap = (storage: Store = defaultStorage()): boolean =>
  readFlag(MINIMAP_KEY, storage);

const listeners = new Set<() => void>();

export function writeMinimap(on: boolean, storage: Store = defaultStorage()): void {
  writeFlag(MINIMAP_KEY, on, storage);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMinimap(): readonly [boolean, (on: boolean) => void] {
  const shown = useSyncExternalStore(subscribe, () => readMinimap());
  return [shown, writeMinimap];
}
