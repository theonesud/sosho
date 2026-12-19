import { useSyncExternalStore } from "react";

export interface SettingsState {
  readonly open: boolean;
  readonly page: string;
}

export interface SettingsStore {
  readonly snapshot: () => SettingsState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly openAt: (page?: string) => void;
  readonly setOpen: (open: boolean) => void;
  readonly setPage: (page: string) => void;
}

export function createSettingsStore(): SettingsStore {
  let state: SettingsState = { open: false, page: "general" };
  const listeners = new Set<() => void>();
  const update = (next: SettingsState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    snapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openAt: (page) => update({ open: true, page: page ?? state.page }),
    setOpen: (open) => update({ ...state, open }),
    setPage: (page) => update({ ...state, page }),
  };
}

export const settings = createSettingsStore();

export const openSettings = (page?: string): void => settings.openAt(page);

export function useSettings(): SettingsState {
  return useSyncExternalStore(settings.subscribe, settings.snapshot);
}
