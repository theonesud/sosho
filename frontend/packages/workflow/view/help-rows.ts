import type { HelpRow } from "../../../shell/canvas/help-box";

interface WorkflowHelpRow extends HelpRow {
  readonly run: boolean;
}

const row = (action: string, keys: readonly string[], run: boolean): WorkflowHelpRow => ({
  action,
  keys,
  run,
});

const HELP_ROWS: readonly WorkflowHelpRow[] = [
  row("Zoom in", ["mod+="], true),
  row("Zoom out", ["mod+-"], true),
  row("Reset zoom", ["mod+0"], true),
  row("Fit all", ["shift+1"], true),
  row("Select all", ["mod+a"], false),
  row("Clear selection", ["escape"], false),
  row("Copy", ["mod+c"], false),
  row("Paste", ["mod+v"], false),
  row("Duplicate", ["mod+d"], false),
  row("Delete", ["delete", "Backspace"], false),
  row("Tidy layout", ["t"], false),
  row("Undo", ["mod+z"], false),
  row("Redo", ["mod+shift+z", "mod+y"], false),
];

export function helpRows(runMode: boolean): readonly HelpRow[] {
  return runMode ? HELP_ROWS.filter((entry) => entry.run) : HELP_ROWS;
}
