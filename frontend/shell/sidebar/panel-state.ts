export const HOVER_CLOSE_DELAY_MS = 300;

export type OpenVia = "hover" | "click";

export interface PanelState {
  readonly open: boolean;
  readonly pinned: boolean;
  readonly via: OpenVia;
}

export interface SectionClick {
  readonly state: PanelState;
  readonly go: boolean;
}

export function sectionClick(
  state: PanelState,
  activeId: string | null,
  clickedId: string,
): SectionClick {
  return { state: { ...state, open: true, via: "click" }, go: clickedId !== activeId };
}

export function openPanel(state: PanelState, via: OpenVia): PanelState {
  return state.open ? state : { ...state, open: true, via };
}

export function togglePanel(state: PanelState): PanelState {
  return { ...state, open: !state.open, via: "click" };
}

export function canvasClick(state: PanelState): PanelState {
  return state.pinned || !state.open ? state : { ...state, open: false };
}

export function hoverLeave(state: PanelState): PanelState {
  return state.open && state.via === "hover" && !state.pinned ? { ...state, open: false } : state;
}

export function setPinned(state: PanelState, pinned: boolean): PanelState {
  return { open: state.open || pinned, pinned, via: pinned ? "click" : state.via };
}

export function escapes(state: PanelState): boolean {
  return state.open && !state.pinned;
}
