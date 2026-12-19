import type { Command } from "../../shell/commands/command";

const atlas = (id: string, label: string, keys: readonly string[]): Command => ({
  id: `atlas.${id}`,
  label,
  keys,
  section: "atlas",
});

export const ATLAS_COMMANDS: readonly Command[] = [
  atlas("next-issue", "Next issue", ["j"]),
  atlas("previous-issue", "Previous issue", ["k"]),
  atlas("tidy", "Tidy layout", ["t"]),
];
