import type { ShellPackage } from "../package";
import { type Command, GLOBAL } from "./command";

const shell = (id: string, label: string, keys: readonly string[]): Command => ({
  id,
  label,
  keys,
  section: GLOBAL,
  owner: "shell",
});

const canvas = (id: string, label: string, keys: readonly string[]): Command => ({
  id,
  label,
  keys,
  section: GLOBAL,
});

export const SHELL_COMMANDS: readonly Command[] = [
  shell("palette.open", "Open the command box", ["mod+k"]),
  shell("help.open", "Show the shortcuts", ["?"]),
  shell("panel.toggle", "Hide or show the side panel", ["mod+\\"]),
  canvas("escape", "Close the top layer", ["escape"]),
  canvas("camera.zoom-in", "Zoom in", ["mod+="]),
  canvas("camera.zoom-out", "Zoom out", ["mod+-"]),
  canvas("camera.zoom-reset", "Reset zoom to 100%", ["mod+0"]),
  canvas("camera.fit", "Fit all", ["shift+1"]),
  canvas("camera.pan", "Pan the canvas", ["space"]),
];

export function sectionCommand(id: string, label: string, index: number): Command {
  return shell(`section.open.${id}`, `Open ${label}`, [`mod+${index + 1}`, `alt+${index + 1}`]);
}

export function allCommands(packages: readonly ShellPackage[]): readonly Command[] {
  return [
    ...packages.map((item, at) => sectionCommand(item.section.id, item.section.label, at)),
    ...SHELL_COMMANDS,
    ...packages.flatMap((item) => item.commands ?? []),
  ];
}
