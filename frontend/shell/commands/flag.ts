import { useSyncExternalStore } from "react";

export interface Flag {
  readonly get: () => boolean;
  readonly set: (value: boolean) => void;
  readonly toggle: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createFlag(): Flag {
  let value = false;
  const listeners = new Set<() => void>();
  const set = (next: boolean) => {
    if (next === value) return;
    value = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => value,
    set,
    toggle: () => set(!value),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const paletteFlag = createFlag();
export const helpFlag = createFlag();

export function useFlag(flag: Flag): boolean {
  return useSyncExternalStore(flag.subscribe, flag.get);
}
