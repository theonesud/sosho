import type { ContextTarget } from "../../../shell/canvas/scene";
import { type Selection, selectedIds } from "./editor-state";

export type ContextCommand =
  | "copy"
  | "paste"
  | "duplicate"
  | "delete"
  | "delete-wire"
  | "select-all"
  | "tidy";

export type ContextEntry =
  | {
      readonly kind: "command";
      readonly command: ContextCommand;
      readonly label: string;
      readonly shortcut: string;
      readonly disabled: boolean;
      readonly destructive: boolean;
    }
  | { readonly kind: "new-node" }
  | { readonly kind: "separator"; readonly id: string };

export interface ContextState {
  readonly canPaste: boolean;
  readonly canDelete: boolean;
  readonly selectedCount: number;
  readonly nodeCount: number;
  readonly canTidy: boolean;
}

const SEPARATOR: ContextEntry = { kind: "separator", id: "separator" };

function command(
  name: ContextCommand,
  label: string,
  shortcut: string,
  disabled: boolean,
  destructive = false,
): ContextEntry {
  return { kind: "command", command: name, label, shortcut, disabled, destructive };
}

export function contextEntries(
  target: ContextTarget,
  state: ContextState,
): readonly ContextEntry[] {
  const noSelection = state.selectedCount === 0;
  const paste = command("paste", "Paste", "mod+v", !state.canPaste);
  if (target.kind === "wire") {
    return [command("delete-wire", "Delete wire", "delete", !state.canDelete, true)];
  }
  if (target.kind === "node") {
    return [
      command("copy", "Copy", "mod+c", noSelection),
      paste,
      command("duplicate", "Duplicate", "mod+d", noSelection),
      SEPARATOR,
      command("delete", "Delete", "delete", !state.canDelete, true),
    ];
  }
  const allSelected = state.selectedCount >= state.nodeCount;
  return [
    paste,
    { kind: "new-node" },
    SEPARATOR,
    command("select-all", "Select all", "mod+a", state.nodeCount === 0 || allSelected),
    command("tidy", "Tidy layout", "t", !state.canTidy),
  ];
}

export function resolveTarget(target: ContextTarget, nodeIds: ReadonlySet<string>): ContextTarget {
  return target.kind === "node" && !nodeIds.has(target.id) ? { kind: "canvas" } : target;
}

export function selectionForTarget(target: ContextTarget, current: Selection): Selection | null {
  if (target.kind === "wire") {
    return current.kind === "wire" && current.id === target.id ? null : target;
  }
  if (target.kind === "node") {
    return selectedIds(current).includes(target.id) ? null : { kind: "node", id: target.id };
  }
  return null;
}
