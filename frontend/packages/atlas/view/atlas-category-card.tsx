import { BUSINESS_GROUPS, OVERVIEW_GROUPS } from "../model/business-copy";
import type { CategoryKey } from "../model/counts";
import { buildFixFirst } from "../model/fix-first";
import type { AtlasSeverity } from "../scene/types";

const CATEGORIES: readonly {
  readonly key: CategoryKey;
  readonly title: string;
  readonly tone: AtlasSeverity;
}[] = [...BUSINESS_GROUPS, ...OVERVIEW_GROUPS];

export function CategoryCountCard({
  counts,
}: {
  readonly counts: Readonly<Record<CategoryKey, number>>;
}) {
  const { rows } = buildFixFirst(CATEGORIES, counts);
  return (
    <div className="atlas-view-list atlas-card-categories">
      {rows.length === 0 ? <p className="atlas-nothing">Nothing found</p> : null}
      {rows.map((row) => (
        <div key={row.key} className="atlas-nav-row" data-accent={row.key}>
          <span className="atlas-dot" data-accent={row.key} aria-hidden="true" />
          <span className="atlas-unit-name">{row.title}</span>
          <span className="atlas-badge-count" data-tone={row.tone}>
            {row.count}
          </span>
        </div>
      ))}
    </div>
  );
}
