import type { SettingsPage } from "./types";

export function mergePages(
  general: SettingsPage,
  extra: readonly SettingsPage[],
  shortcuts: SettingsPage | null,
): readonly SettingsPage[] {
  const seen = new Set([general.id, shortcuts?.id]);
  const unique = extra.filter((page) => !seen.has(page.id) && seen.add(page.id));
  return shortcuts ? [general, ...unique, shortcuts] : [general, ...unique];
}

export function activePage(pages: readonly SettingsPage[], id: string): SettingsPage | null {
  return pages.find((page) => page.id === id) ?? pages[0] ?? null;
}
