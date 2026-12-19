import { useCallback, useState } from "react";
import { readPinned, writePinned } from "../lib/storage";
import {
  canvasClick,
  openPanel,
  type PanelState,
  sectionClick,
  setPinned,
  togglePanel,
} from "./panel-state";

export interface PanelApi {
  readonly state: PanelState;
  readonly clickSection: (activeId: string | null, clickedId: string) => boolean;
  readonly open: () => void;
  readonly toggle: () => void;
  readonly hide: () => void;
  readonly pin: (pinned: boolean) => void;
}

export function usePanel(): PanelApi {
  const [state, setState] = useState<PanelState>(() => ({ open: true, pinned: readPinned() }));
  const clickSection = useCallback(
    (activeId: string | null, clickedId: string) => {
      const next = sectionClick(state, activeId, clickedId);
      setState(next.state);
      return next.go;
    },
    [state],
  );
  const open = useCallback(() => setState(openPanel), []);
  const toggle = useCallback(() => setState(togglePanel), []);
  const hide = useCallback(() => setState(canvasClick), []);
  const pin = useCallback((pinned: boolean) => {
    writePinned(pinned);
    setState((current) => setPinned(current, pinned));
  }, []);
  return { state, clickSection, open, toggle, hide, pin };
}
