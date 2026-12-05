export interface Move {
  readonly url: string;
  readonly replace: boolean;
}

export interface NavGuard {
  readonly setDirty: (value: boolean) => void;
  readonly isDirty: () => boolean;
  readonly attempt: (move: Move) => "go" | "held";
  readonly held: () => Move | null;
  readonly discard: () => Move | null;
  readonly stay: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createGuard(): NavGuard {
  let dirty = false;
  let pending: Move | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    setDirty: (value) => {
      dirty = value;
    },
    isDirty: () => dirty,
    attempt: (move) => {
      if (!dirty) return "go";
      pending = move;
      notify();
      return "held";
    },
    held: () => pending,
    discard: () => {
      const move = pending;
      pending = null;
      dirty = false;
      notify();
      return move;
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

export type LocationDecision =
  | { readonly kind: "ignore" }
  | { readonly kind: "apply"; readonly move: Move }
  | { readonly kind: "restore"; readonly url: string };

export function handleLocationChange(
  guard: NavGuard,
  committed: string,
  next: string,
): LocationDecision {
  if (next === committed) return { kind: "ignore" };
  const move = { url: next, replace: true };
  if (guard.attempt(move) === "go") return { kind: "apply", move };
  return { kind: "restore", url: committed };
}

export function unloadBlocked(guard: NavGuard): boolean {
  return guard.isDirty();
}
