export const LATEST = "latest";

export function versionChoice(version: number | null): string {
  return version === null ? LATEST : String(version);
}

export function versionFromChoice(choice: string): number | null {
  return choice === LATEST ? null : Number(choice);
}

export function workflowAdvancedSummary(version: number | null): string {
  return version === null ? "Follows the latest version" : `Pinned to v${version}`;
}
