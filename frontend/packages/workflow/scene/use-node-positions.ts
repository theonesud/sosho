import { useMemo, useRef, useState } from "react";
import type { MoveNodes } from "../../../shell/canvas/use-node-drag";
import type { GraphLayout } from "./layout";
import { applyOverrides, moveGroup, NO_OVERRIDES, type Overrides } from "./positions";

export interface PositionStore {
  readonly overrides: Overrides;
  readonly set: (next: Overrides) => void;
  readonly commit: (from: Overrides) => void;
}

interface Held {
  readonly scope: string;
  readonly overrides: Overrides;
}

export function useScopedPositions(scope: string): PositionStore {
  const [held, setHeld] = useState<Held>({ scope, overrides: NO_OVERRIDES });
  const overrides = held.scope === scope ? held.overrides : NO_OVERRIDES;
  return useMemo(
    () => ({
      overrides,
      set: (next) => setHeld({ scope, overrides: next }),
      commit: () => undefined,
    }),
    [scope, overrides],
  );
}

export function useNodePositions(base: GraphLayout, store: PositionStore) {
  const layout = useMemo(() => applyOverrides(base, store.overrides), [base, store.overrides]);
  const latest = useRef({ layout, store });
  latest.current = { layout, store };
  const start = useRef<Overrides | null>(null);
  const moves = useMemo<MoveNodes>(
    () => ({
      begin: () => {
        start.current = latest.current.store.overrides;
      },
      move: (origins, delta) => {
        const { layout: current, store: target } = latest.current;
        target.set(moveGroup(current, target.overrides, origins, delta));
      },
      commit: () => {
        const from = start.current;
        start.current = null;
        if (from) latest.current.store.commit(from);
      },
      cancel: () => {
        const from = start.current;
        start.current = null;
        if (from) latest.current.store.set(from);
      },
    }),
    [],
  );
  return { layout, moves };
}
