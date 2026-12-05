import { useCallback, useState } from "react";
import { readCollapsed, writeCollapsed } from "../lib/storage";

export function usePanelCollapsed(): readonly [boolean, (collapsed: boolean) => void] {
  const [collapsed, setState] = useState(() => readCollapsed());
  const set = useCallback((next: boolean) => {
    setState(next);
    writeCollapsed(next);
  }, []);
  return [collapsed, set];
}
