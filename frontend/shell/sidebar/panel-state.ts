export interface PanelState {
  readonly open: boolean;
  readonly pinned: boolean;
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
  if (clickedId !== activeId) return { state: { ...state, open: true }, go: true };
  return { state: { ...state, open: !state.open }, go: false };
}

export function openPanel(state: PanelState): PanelState {
  return state.open ? state : { ...state, open: true };
}

export function togglePanel(state: PanelState): PanelState {
  return { ...state, open: !state.open };
}

export function canvasClick(state: PanelState): PanelState {
  return state.pinned || !state.open ? state : { ...state, open: false };
}

export function setPinned(state: PanelState, pinned: boolean): PanelState {
  return { open: state.open || pinned, pinned };
}

export function escapes(state: PanelState): boolean {
  return state.open && !state.pinned;
}
