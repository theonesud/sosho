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
  type FindingsIndex,
  repoCounts,
  sumKeys,
  totalsOf,
} from "./findings-index";
import type { AtlasSnapshot } from "./schema";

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
