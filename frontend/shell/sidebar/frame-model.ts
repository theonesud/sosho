import type { HelpRow } from "../canvas/help-box";
import type { RouteBase, ShellPackage } from "../package";

export function sectionOfRoute(
  packages: readonly ShellPackage[],
  route: RouteBase,
): ShellPackage | null {
  return packages.find((item) => item.screens.some((screen) => screen.matches(route))) ?? null;
}

export const SHELL_ROWS: readonly HelpRow[] = [
  { action: "Open a section", keys: ["mod+1", "mod+2"] },
  { action: "Hide or show the side panel", keys: ["mod+\\"] },
  { action: "Close the top layer", keys: ["escape"] },
];

export function shortcutRows(packages: readonly ShellPackage[]): readonly HelpRow[] {
  const seen = new Set<string>();
  const rows: HelpRow[] = [];
  for (const row of [...SHELL_ROWS, ...packages.flatMap((item) => item.shortcuts ?? [])]) {
    if (seen.has(row.action)) continue;
    seen.add(row.action);
    rows.push(row);
  }
  return rows;
}
