import type { AtlasGraphEdge, AtlasIssueKey } from "../scene/types";
import {
  BUSINESS_GROUPS,
  type BusinessGroupKey,
  issueKeysForCategory,
  issueKeysForOverview,
  OVERVIEW_GROUPS,
  type OverviewGroupKey,
} from "./business-copy";
import {
  buildFindingsIndex,
  countsByKey,
  type FindingsIndex,
  type FindingsNode,
  findingsForEdge,
  findingsForNode,
  type KeyCount,
  repoCounts,
  sumKeys,
  totalsOf,
} from "./findings-index";
import { isRealTypeDrift } from "./labels";
import type { AtlasSnapshot } from "./schema";

export type CategoryKey = BusinessGroupKey | OverviewGroupKey;

export interface PanelCounts {
  readonly categories: Readonly<Record<BusinessGroupKey, number>>;
  readonly overview: Readonly<Record<OverviewGroupKey, number>>;

  readonly errors: number;
  readonly warnings: number;
}
export function panelCounts(index: FindingsIndex): PanelCounts {
  const counts = repoCounts(index);
  const categories = {} as Record<BusinessGroupKey, number>;
  for (const entry of BUSINESS_GROUPS) {
    categories[entry.key] = sumKeys(counts, issueKeysForCategory(entry.key));
  }
  const overview = {} as Record<OverviewGroupKey, number>;
  for (const entry of OVERVIEW_GROUPS) {
    overview[entry.key] = sumKeys(counts, issueKeysForOverview(entry.key));
  }
  const totals = totalsOf(counts);
  return { categories, overview, errors: totals.errors, warnings: totals.warnings };
}

export function panelCountsFor(snapshot: AtlasSnapshot): PanelCounts {
  return panelCounts(buildFindingsIndex(snapshot));
}

export function categoryCountsFrom(
  counts: ReadonlyMap<AtlasIssueKey, KeyCount>,
): Record<CategoryKey, number> {
  const out = {} as Record<CategoryKey, number>;
  for (const group of BUSINESS_GROUPS) {
    out[group.key] = sumKeys(counts, issueKeysForCategory(group.key));
  }
  for (const group of OVERVIEW_GROUPS) {
    out[group.key] = sumKeys(counts, issueKeysForOverview(group.key));
  }
  return out;
}

export function categoryCountsForNode(
  index: FindingsIndex,
  node: FindingsNode,
): Record<CategoryKey, number> {
  const { primary, god } = findingsForNode(index, node);
  return categoryCountsFrom(countsByKey(primary, god));
}

export function categoryCountsForEdge(
  index: FindingsIndex,
  edge: AtlasGraphEdge,
): Record<CategoryKey, number> {
  const found = findingsForEdge(index, edge.from, edge.to);
  const counts = new Map<AtlasIssueKey, KeyCount>();
  const put = (key: AtlasIssueKey, total: number, errors: number): void => {
    if (total > 0) counts.set(key, { total, errors });
  };
  put(
    "type_drift",
    found.typeDrift.length,
    found.typeDrift.filter((t) => isRealTypeDrift(t.issue)).length,
  );
  put("arch_violations", found.archViolations.length, found.archViolations.length);
  put("cycles", found.cycles.length, found.cycles.length);
  put("duplicates", found.duplicates.length, 0);
  put("hidden_coupling", found.coChange.length, 0);
  return categoryCountsFrom(counts);
}
