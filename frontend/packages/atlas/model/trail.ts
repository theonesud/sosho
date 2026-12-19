export interface TrailView {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export interface TrailEntry {
  readonly nodeId: string | null;
  readonly edgeId: string | null;
  readonly detour: boolean;
  readonly view: TrailView | null;
}

const LIMIT = 30;

export function pushTrail(trail: readonly TrailEntry[], entry: TrailEntry): readonly TrailEntry[] {
  const last = trail.at(-1);
  if (
    last &&
    last.nodeId === entry.nodeId &&
    last.edgeId === entry.edgeId &&
    last.detour === entry.detour
  ) {
    return trail;
  }
  return [...trail, entry].slice(-LIMIT);
}

export function popTrail(trail: readonly TrailEntry[]): {
  readonly entry: TrailEntry | null;
  readonly rest: readonly TrailEntry[];
} {
  const entry = trail.at(-1) ?? null;
  return { entry, rest: entry ? trail.slice(0, -1) : trail };
}

export interface GroupCounts {
  readonly groups: number;
  readonly findings: number;
}

export function groupCounts(
  stories: readonly { readonly items: readonly unknown[] }[],
  findings?: number,
): GroupCounts {
  return {
    groups: stories.length,
    findings: findings ?? stories.reduce((sum, story) => sum + story.items.length, 0),
  };
}

export function countLine(here: number, counts: GroupCounts): string {
  const findings = `${here} ${here === 1 ? "finding" : "findings"}`;
  if (counts.groups <= 1) return findings;
  return `${findings} here. ${counts.groups} groups, ${counts.findings} findings in all.`;
}
