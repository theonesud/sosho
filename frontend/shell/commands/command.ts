export const GLOBAL = "global";

export interface Command {
  readonly id: string;
  readonly label: string;
  readonly keys: readonly string[];
  readonly section: string;
  readonly scope?: "edit";
  readonly owner?: "shell";
}

export interface Runner {
  readonly run: () => void;
  readonly enabled?: () => boolean;
}

export interface CommandView extends Command {
  readonly runner: Runner | null;
}

export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly hint?: string;
  readonly run: () => void;
}

export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

const ALPHANUMERIC = /^[a-z0-9]$/i;

export function keyMatches(spec: string, input: KeyInput): boolean {
  const parts = spec.split("+");
  const key = parts.at(-1) ?? "";
  const mods = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
  const wantsMod = mods.has("mod");
  if (wantsMod !== (input.ctrlKey || input.metaKey)) return false;
  if (mods.has("alt") !== input.altKey) return false;
  if (input.key.toLowerCase() !== key.toLowerCase()) return false;
  if (mods.has("shift")) return input.shiftKey;
  return input.shiftKey ? !ALPHANUMERIC.test(input.key) : true;
}

export function commandKeyMatch(command: Command, input: KeyInput): boolean {
  return command.keys.some((spec) => keyMatches(spec, input));
}

export function isRunnable(command: CommandView): boolean {
  const runner = command.runner;
  return runner !== null && (runner.enabled?.() ?? true);
}

export function commandsFor(
  commands: readonly CommandView[],
  section: string | null,
  readOnly = false,
): readonly CommandView[] {
  return commands.filter(
    (command) =>
      (command.section === GLOBAL || command.section === section) &&
      !(readOnly && command.scope === "edit"),
  );
}

export function paletteCommands(
  commands: readonly CommandView[],
  section: string | null,
): readonly CommandView[] {
  return commandsFor(commands, section).filter(isRunnable);
}

export function dedupeItems(items: readonly PaletteItem[]): readonly PaletteItem[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

export function groupItems(
  items: readonly PaletteItem[],
): readonly { readonly group: string; readonly items: readonly PaletteItem[] }[] {
  const groups = new Map<string, PaletteItem[]>();
  for (const item of dedupeItems(items)) {
    const list = groups.get(item.group);
    if (list) list.push(item);
    else groups.set(item.group, [item]);
  }
  return [...groups].map(([group, list]) => ({ group, items: list }));
}
