import type { HelpRow } from "../../../shell/canvas/help-box";

interface WorkflowHelpRow extends HelpRow {
  readonly run: boolean;
}

const HELP_ROWS: readonly WorkflowHelpRow[] = [
  { action: "Pan", keys: ["Drag"], run: true },
  { action: "Select or expand a node", keys: ["Click"], run: true },
  { action: "Add to selection", keys: ["shift+Click"], run: false },
  { action: "Box select", keys: ["shift+Drag"], run: false },
  { action: "Select all", keys: ["mod+a"], run: false },
  { action: "Copy", keys: ["mod+c"], run: false },
  { action: "Paste", keys: ["mod+v"], run: false },
  { action: "Duplicate", keys: ["mod+d"], run: false },
  { action: "Delete", keys: ["delete"], run: false },
  { action: "Undo, redo", keys: ["mod+z", "mod+shift+z"], run: false },
  { action: "Collapse or clear", keys: ["escape"], run: true },
  { action: "Connect two dots", keys: ["Drag"], run: false },
  { action: "Add a node from the bar", keys: ["Click"], run: false },
];

export function helpRows(runMode: boolean): readonly WorkflowHelpRow[] {
  return runMode ? HELP_ROWS.filter((row) => row.run) : HELP_ROWS;
}
