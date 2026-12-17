import type { BusinessGroupKey, OverviewGroupKey } from "./business-copy";
import type { AtlasSnapshot } from "./schema";
import { countOverviewIssues, countTourSeverities, countTourStopsByCategory } from "./tour";

export interface AtlasSnapshotComparison {
  readonly categoryDeltas: Readonly<Record<BusinessGroupKey, number>>;
  readonly overviewDeltas: Readonly<Record<OverviewGroupKey, number>>;
  readonly errorDelta: number;
  readonly warningDelta: number;
  readonly totalDelta: number;
}

export function compareAtlasSnapshots(
  current: AtlasSnapshot,
  baseline: AtlasSnapshot,
): AtlasSnapshotComparison {
  const afterCat = countTourStopsByCategory(current);
  const beforeCat = countTourStopsByCategory(baseline);
  const categoryDeltas: Record<BusinessGroupKey, number> = {
    live_risk: afterCat.live_risk - beforeCat.live_risk,
    tangled: afterCat.tangled - beforeCat.tangled,
    fragile_core: afterCat.fragile_core - beforeCat.fragile_core,
    waste: afterCat.waste - beforeCat.waste,
  };

  const afterOverview = countOverviewIssues(current);
  const beforeOverview = countOverviewIssues(baseline);
  const overviewDeltas: Record<OverviewGroupKey, number> = {
    complexity: afterOverview.complexity - beforeOverview.complexity,
    untested: afterOverview.untested - beforeOverview.untested,
    unused_code: afterOverview.unused_code - beforeOverview.unused_code,
    outdated: afterOverview.outdated - beforeOverview.outdated,
  };

  const afterSev = countTourSeverities(current);
  const beforeSev = countTourSeverities(baseline);
  const errorDelta = afterSev.errors - beforeSev.errors;
  const warningDelta = afterSev.warnings - beforeSev.warnings;

  return {
    categoryDeltas,
    overviewDeltas,
    errorDelta,
    warningDelta,
    totalDelta: errorDelta + warningDelta,
  };
}

export function formatRelativeTime(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (!iso) return "";
  const parsedMs = Date.parse(iso);
  if (Number.isNaN(parsedMs)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 30) {
    const days = Math.floor(diffSec / 86400);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }
  if (diffSec < 86400 * 365) {
    const months = Math.floor(diffSec / (86400 * 30));
    return months === 1 ? "1 month ago" : `${months} months ago`;
  }
  const years = Math.floor(diffSec / (86400 * 365));
  return years === 1 ? "1 year ago" : `${years} years ago`;
}
