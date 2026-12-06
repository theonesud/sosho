import { useMemo, useRef, useState } from "react";
import { useTweened } from "../../../shell/canvas/camera";
import type { MoveNodes } from "../../../shell/canvas/use-node-drag";
import type { GraphLayout } from "./layout";
import { applyOverrides, moveGroup, NO_OVERRIDES, type Overrides } from "./positions";
import { mixLayout, sameRects } from "./tween";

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

export function useNodePositions(base: GraphLayout, store: PositionStore, epoch: string) {
  const settled = useMemo(() => applyOverrides(base, store.overrides), [base, store.overrides]);
  const dragging = useRef(false);
  const { value: layout, glide } = useTweened(
    settled,
    mixLayout,
    sameRects,
    dragging.current,
    epoch,
  );
  const latest = useRef({ layout: settled, store });
  latest.current = { layout: settled, store };
  const start = useRef<Overrides | null>(null);
  const moves = useMemo<MoveNodes>(
    () => ({
      begin: () => {
        dragging.current = true;
        start.current = latest.current.store.overrides;
      },
      move: (origins, delta) => {
        const { layout: current, store: target } = latest.current;
        target.set(moveGroup(current, target.overrides, origins, delta));
      },
      commit: () => {
        dragging.current = false;
        const from = start.current;
        start.current = null;
        if (from) latest.current.store.commit(from);
      },
      cancel: () => {
        dragging.current = false;
        const from = start.current;
        start.current = null;
        if (from) latest.current.store.set(from);
      },
    }),
    [],
  );
  return { layout, settled, glide, moves };
}
