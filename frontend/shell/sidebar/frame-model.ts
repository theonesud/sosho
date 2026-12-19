import type { CommandView } from "../commands/command";
import type { RouteBase, ShellPackage } from "../package";

export function sectionOfRoute(
  packages: readonly ShellPackage[],
  route: RouteBase,
): ShellPackage | null {
  return packages.find((item) => item.screens.some((screen) => screen.matches(route))) ?? null;
}

export interface SettingRow {
  readonly action: string;
  readonly keys: readonly string[];
}

export function settingRows(commands: readonly CommandView[]): readonly SettingRow[] {
  const seen = new Set<string>();
  const rows: SettingRow[] = [];
  for (const command of commands) {
    if (command.keys.length === 0) continue;
    const key = `${command.label}|${command.keys.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ action: command.label, keys: command.keys });
  }
  return rows;
}
