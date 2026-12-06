import type { HelpRow } from "../../../shell/canvas/help-box";

interface WorkflowHelpRow extends HelpRow {
  readonly runKeys: readonly string[] | null;
}

const row = (
  group: string,
  action: string,
  keys: readonly string[],
  run: readonly string[] | "same" | null = null,
): WorkflowHelpRow => ({ group, action, keys, runKeys: run === "same" ? keys : run });

const SHARED_PAN = ["Scroll", "shift+Scroll", "Right drag", "Middle drag", "space+Drag"];

const HELP_ROWS: readonly WorkflowHelpRow[] = [
  row("View", "Pan", SHARED_PAN, ["Drag", ...SHARED_PAN]),
  row("View", "Zoom", ["mod+Scroll", "Pinch", "mod+=", "mod+-"], "same"),
  row("View", "Reset zoom", ["mod+0"], "same"),
  row("View", "Fit all", ["shift+1"], "same"),
  row("Edit", "Select", ["Click", "Drag empty canvas"], ["Click"]),
  row("Edit", "Add to selection", ["shift+Click", "shift+Drag", "mod+Drag"]),
  row("Edit", "Toggle in selection", ["mod+Click"]),
  row("Edit", "Select all", ["mod+a"]),
  row("Edit", "Clear selection", ["escape", "Click empty canvas"], ["Click empty canvas"]),
  row("Edit", "Context menu", ["Right click"]),
  row("Edit", "Connect two dots", ["Drag"]),
  row("Edit", "Copy", ["mod+c"]),
  row("Edit", "Paste", ["mod+v"]),
  row("Edit", "Duplicate", ["mod+d"]),
  row("Edit", "Delete", ["delete", "Backspace"]),
  row("Edit", "Undo", ["mod+z"]),
  row("Edit", "Redo", ["mod+shift+z", "mod+y"]),
];

export function helpRows(runMode: boolean): readonly HelpRow[] {
  if (!runMode) return HELP_ROWS;
  return HELP_ROWS.flatMap((entry) =>
    entry.runKeys === null ? [] : [{ ...entry, keys: entry.runKeys }],
  );
}
