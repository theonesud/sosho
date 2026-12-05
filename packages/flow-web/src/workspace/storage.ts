const PREFIX = "sosho.";
export const PANEL_KEY = `${PREFIX}panel.collapsed.v2`;
export const MUTE_KEY = `${PREFIX}mute`;

export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;
type Store = KeyValueStore | null;

export function defaultStorage(): KeyValueStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function flag(key: string, storage: Store): boolean {
  try {
    return storage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setFlag(key: string, on: boolean, storage: Store): void {
  try {
    storage?.setItem(key, on ? "1" : "0");
  } catch {
    return;
  }
}

export const isMuted = (storage: Store = defaultStorage()): boolean => flag(MUTE_KEY, storage);
export const setMuted = (muted: boolean, storage: Store = defaultStorage()): void =>
  setFlag(MUTE_KEY, muted, storage);
export const readCollapsed = (storage: Store = defaultStorage()): boolean =>
  flag(PANEL_KEY, storage);
export const writeCollapsed = (collapsed: boolean, storage: Store = defaultStorage()): void =>
  setFlag(PANEL_KEY, collapsed, storage);
