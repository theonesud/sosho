import type { HelpRow } from "../../../shell/canvas/help-box";

interface WorkflowHelpRow extends HelpRow {
  readonly run: boolean;
}

const row = (
  group: string,
  action: string,
  keys: readonly string[],
  run: boolean,
): WorkflowHelpRow => ({ group, action, keys, run });

const HELP_ROWS: readonly WorkflowHelpRow[] = [
  row("View", "Zoom in", ["mod+="], true),
  row("View", "Zoom out", ["mod+-"], true),
  row("View", "Reset zoom", ["mod+0"], true),
  row("View", "Fit all", ["shift+1"], true),
  row("Edit", "Select all", ["mod+a"], false),
  row("Edit", "Clear selection", ["escape"], false),
  row("Edit", "Copy", ["mod+c"], false),
  row("Edit", "Paste", ["mod+v"], false),
  row("Edit", "Duplicate", ["mod+d"], false),
  row("Edit", "Delete", ["delete", "Backspace"], false),
  row("Edit", "Undo", ["mod+z"], false),
  row("Edit", "Redo", ["mod+shift+z", "mod+y"], false),
];

export function helpRows(runMode: boolean): readonly HelpRow[] {
  return runMode ? HELP_ROWS.filter((entry) => entry.run) : HELP_ROWS;
}
