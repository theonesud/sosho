import type { Selection } from "./editor-state";

export function openPanelId(selection: Selection, panelId: string | null): string | null {
  return selection.kind === "node" && selection.id === panelId ? panelId : null;
}
