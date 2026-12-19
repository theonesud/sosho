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

export interface KeyPress {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export type PanelKey =
  | { readonly kind: "section"; readonly index: number }
  | { readonly kind: "toggle" };

export function panelKey(input: KeyPress, sectionCount: number): PanelKey | null {
  if (!(input.ctrlKey || input.metaKey) || input.altKey || input.shiftKey) return null;
  if (input.key === "\\") return { kind: "toggle" };
  const digit = Number(input.key);
  if (Number.isInteger(digit) && digit >= 1 && digit <= sectionCount) {
    return { kind: "section", index: digit - 1 };
  }
  return null;
}
