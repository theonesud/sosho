export type Go = () => void;

export interface NavGuard {
  readonly setDirty: (value: boolean) => void;
  readonly isDirty: () => boolean;
  readonly attempt: (go: Go) => boolean;
  readonly held: () => Go | null;
  readonly discard: () => void;
  readonly stay: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createGuard(): NavGuard {
  let dirty = false;
  let pending: Go | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    setDirty: (value) => {
      dirty = value;
    },
    isDirty: () => dirty,
    attempt: (go) => {
      if (!dirty) {
        go();
        return true;
      }
      pending = go;
      notify();
      return false;
    },
    held: () => pending,
    discard: () => {
      const go = pending;
      pending = null;
      dirty = false;
      notify();
      go?.();
    },
    stay: () => {
      pending = null;
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface LocationIo {
  readonly restore: (url: string) => void;
  readonly apply: (url: string) => void;
}

export function handleLocationChange(
  guard: NavGuard,
  committed: string,
  next: string,
  io: LocationIo,
) {
  if (next === committed) return;
  if (!guard.isDirty()) return io.apply(next);
  io.restore(committed);
  guard.attempt(() => io.apply(next));
}

export function unloadBlocked(guard: NavGuard, event: Pick<BeforeUnloadEvent, "preventDefault">) {
  if (!guard.isDirty()) return false;
  event.preventDefault();
  return true;
}
