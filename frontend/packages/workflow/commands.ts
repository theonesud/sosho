import type { Command } from "../../shell/commands/command";

const edit = (id: string, label: string, keys: readonly string[]): Command => ({
  id: `workflow.${id}`,
  label,
  keys,
  section: "workflow",
  scope: "edit",
});

export const WORKFLOW_COMMANDS: readonly Command[] = [
  edit("save", "Save a version", ["mod+s"]),
  edit("select-all", "Select all", ["mod+a"]),
  edit("copy", "Copy", ["mod+c"]),
  edit("paste", "Paste", ["mod+v"]),
  edit("duplicate", "Duplicate", ["mod+d"]),
  edit("delete", "Delete", ["delete", "Backspace"]),
  edit("tidy", "Tidy layout", ["t"]),
  edit("undo", "Undo", ["mod+z"]),
  edit("redo", "Redo", ["mod+shift+z", "mod+y"]),
  edit("move", "Move the selected node", ["arrowleft", "arrowright", "arrowup", "arrowdown"]),
  edit("move-far", "Move the selected node by a larger step", ["shift+arrowup"]),
];
