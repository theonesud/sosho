import type { AtlasSeverity } from "../scene/types";

export interface FixGroupInput<K extends string> {
  readonly key: K;
  readonly title: string;
  readonly tone: AtlasSeverity;
}

export interface FixRow<K extends string> extends FixGroupInput<K> {
  readonly count: number;
}

export interface FixFirstList<K extends string> {
  readonly rows: readonly FixRow<K>[];
  readonly emptyTitles: readonly string[];
}

const SEVERITY_RANK: Readonly<Record<AtlasSeverity, number>> = { danger: 0, warning: 1, ok: 2 };

export function buildFixFirst<K extends string>(
  groups: readonly FixGroupInput<K>[],
  counts: Readonly<Record<K, number>>,
): FixFirstList<K> {
  const rows: FixRow<K>[] = [];
  const emptyTitles: string[] = [];
  for (const group of groups) {
    const count = counts[group.key];
    if (count > 0) rows.push({ ...group, count });
    else emptyTitles.push(group.title);
  }
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort(
    (a, b) =>
      SEVERITY_RANK[a.row.tone] - SEVERITY_RANK[b.row.tone] ||
      b.row.count - a.row.count ||
      a.index - b.index,
  );
  return { rows: indexed.map((entry) => entry.row), emptyTitles };
}
