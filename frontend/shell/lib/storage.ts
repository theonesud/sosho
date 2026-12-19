export const STORAGE_PREFIX = "sosho.";
export const PANEL_KEY = `${STORAGE_PREFIX}panel.collapsed.v2`;

export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;
export type Store = KeyValueStore | null;

export function defaultStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readFlag(key: string, storage: Store): boolean {
  try {
    return storage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function writeFlag(key: string, on: boolean, storage: Store): void {
  try {
    storage?.setItem(key, on ? "1" : "0");
  } catch {
    return;
  }
}

export const readCollapsed = (storage: Store = defaultStorage()): boolean =>
  readFlag(PANEL_KEY, storage);
export const writeCollapsed = (collapsed: boolean, storage: Store = defaultStorage()): void =>
  writeFlag(PANEL_KEY, collapsed, storage);

export const PIN_KEY = `${STORAGE_PREFIX}panel.pinned`;

export const readPinned = (storage: Store = defaultStorage()): boolean =>
  readFlag(PIN_KEY, storage);
export const writePinned = (pinned: boolean, storage: Store = defaultStorage()): void =>
  writeFlag(PIN_KEY, pinned, storage);
