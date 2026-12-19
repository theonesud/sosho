import { useCallback, useEffect, useRef, useState } from "react";
import { readPinned, writePinned } from "../lib/storage";
import {
  canvasClick,
  HOVER_CLOSE_DELAY_MS,
  hoverLeave,
  openPanel,
  type PanelState,
  sectionClick,
  setPinned,
  togglePanel,
} from "./panel-state";

export interface PanelApi {
  readonly state: PanelState;
  readonly clickSection: (activeId: string | null, clickedId: string) => boolean;
  readonly show: () => void;
  readonly keep: () => void;
  readonly leave: () => void;
  readonly toggle: () => void;
  readonly hide: () => void;
  readonly pin: (pinned: boolean) => void;
}

export function usePanel(): PanelApi {
  const [state, setState] = useState<PanelState>(() => ({
    open: true,
    pinned: readPinned(),
    via: "click",
  }));
  const timer = useRef<number | null>(null);
  const keep = useCallback(() => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => keep, [keep]);
  const clickSection = useCallback(
    (activeId: string | null, clickedId: string) => {
      const next = sectionClick(state, activeId, clickedId);
      setState(next.state);
      return next.go;
    },
    [state],
  );
  const show = useCallback(() => {
    keep();
    setState((current) => openPanel(current, "hover"));
  }, [keep]);
  const leave = useCallback(() => {
    keep();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setState(hoverLeave);
    }, HOVER_CLOSE_DELAY_MS);
  }, [keep]);
  const toggle = useCallback(() => setState(togglePanel), []);
  const hide = useCallback(() => setState(canvasClick), []);
  const pin = useCallback((pinned: boolean) => {
    writePinned(pinned);
    setState((current) => setPinned(current, pinned));
  }, []);
  return { state, clickSection, show, keep, leave, toggle, hide, pin };
}
