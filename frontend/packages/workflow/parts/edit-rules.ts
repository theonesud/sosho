import type { Point } from "../../../shell/canvas/scene";
import { copyText, hasNodes, skippedTypes, type Where } from "../model/clipboard";
import type { Workflow } from "../model/schema/workflow";
import type { EditorAction, EditorState } from "./editor-state";
import { selectedIds } from "./editor-state";
import type { Shortcut } from "./shortcuts";

export const NOTHING_TO_PASTE = "Nothing to paste. The clipboard holds no nodes.";

export function skippedNote(workflow: Workflow, text: string): string | null {
  const skipped = skippedTypes(workflow, text);
  if (skipped.length === 0) return null;
  const names = [...new Set(skipped)].map((type) => (type === "start" ? "Start" : "End"));
  return `Skipped ${names.join(" and ")}. A workflow has one of each.`;
}

export const countLabel = (count: number): string => (count === 1 ? "1 node" : `${count} nodes`);

export const copiedText = (state: EditorState): string =>
  `Copied ${countLabel(selectedIds(state.selection).length)}.`;

export function selectionText(state: EditorState, where?: Where): string | null {
  const ids = selectedIds(state.selection);
  return ids.length === 0 ? null : copyText(state.workflow, ids, where);
}

export type KeyDecision =
  | { readonly kind: "none" }
  | { readonly kind: "dispatch"; readonly action: EditorAction; readonly prevent: boolean }
  | { readonly kind: "duplicate" };

export function keyDecision(
  shortcut: Shortcut | null,
  state: EditorState,
  defaultPrevented: boolean,
): KeyDecision {
  const none = state.selection.kind === "none";
  switch (shortcut) {
    case "undo":
    case "redo":
      return { kind: "dispatch", action: { type: shortcut }, prevent: true };
    case "escape":
      if (defaultPrevented || none) return { kind: "none" };
      return {
        kind: "dispatch",
        action: { type: "select", selection: { kind: "none" } },
        prevent: false,
      };
    case "delete":
      return none
        ? { kind: "none" }
        : { kind: "dispatch", action: { type: "delete-selection" }, prevent: true };
    case "selectAll":
      return { kind: "dispatch", action: { type: "select-all" }, prevent: true };
    case "duplicate":
      return { kind: "duplicate" };
    case "tidy":
      return { kind: "dispatch", action: { type: "tidy" }, prevent: true };
    case null:
      return { kind: "none" };
  }
}

export type PasteDecision =
  | { readonly kind: "ignore" }
  | { readonly kind: "paste"; readonly text: string };

export function pasteDecision(system: string, buffer: string | null): PasteDecision {
  const text = hasNodes(system) ? system : (buffer ?? system);
  return text === "" ? { kind: "ignore" } : { kind: "paste", text };
}

export function pasteAction(text: string, newId: () => string, at?: Point): EditorAction | string {
  if (!hasNodes(text)) return NOTHING_TO_PASTE;
  return at ? { type: "paste", text, newId, at } : { type: "paste", text, newId };
}
