import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Point } from "../../../shell/canvas/scene";
import type { GraphLayout } from "./layout";
import {
  applyOverrides,
  moveGroup,
  NO_OVERRIDES,
  type Overrides,
  pruneOverrides,
} from "./positions";

interface Held {
  readonly scope: string;
  readonly overrides: Overrides;
}

export function useNodePositions(base: GraphLayout, scope: string) {
  const [held, setHeld] = useState<Held>({ scope, overrides: NO_OVERRIDES });
  const overrides = held.scope === scope ? held.overrides : NO_OVERRIDES;
  const layout = useMemo(() => applyOverrides(base, overrides), [base, overrides]);
  const latest = useRef(layout);
  latest.current = layout;
  useEffect(() => {
    setHeld((current) => {
      if (current.scope !== scope) return { scope, overrides: NO_OVERRIDES };
      const kept = pruneOverrides(current.overrides, base);
      return kept === current.overrides ? current : { scope, overrides: kept };
    });
  }, [base, scope]);
  const move = useCallback(
    (origins: ReadonlyMap<string, Point>, delta: Point) =>
      setHeld((current) => {
        const from = current.scope === scope ? current.overrides : NO_OVERRIDES;
        return { scope, overrides: moveGroup(latest.current, from, origins, delta) };
      }),
    [scope],
  );
  return { layout, move };
}
