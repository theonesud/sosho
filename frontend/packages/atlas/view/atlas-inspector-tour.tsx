import { useMemo } from "react";
import { ISSUE_BUSINESS_META, type RealIssueKey } from "../model/business-copy";
import type { IssueStory, IssueStoryItem } from "../model/tour";
import { CARD_CAP, ShowAll, useCardDetail } from "./atlas-card-detail";
import { IssueVisualBlock } from "./atlas-inspector-cards";

interface IssueGroup {
  readonly key: RealIssueKey;
  readonly label: string;
  readonly severity: "danger" | "warning";
  readonly shortFix: string;
  readonly items: readonly IssueStoryItem[];
}

interface BrokenFileCluster {
  readonly file: string;
  readonly routes: readonly string[];
  readonly item: IssueStoryItem;
}

function groupStoryItems(items: readonly IssueStoryItem[]): readonly IssueGroup[] {
  const map = new Map<RealIssueKey, IssueStoryItem[]>();
  for (const item of items) {
    const list = map.get(item.issueKey);
    if (list) list.push(item);
    else map.set(item.issueKey, [item]);
  }
  const groups: IssueGroup[] = [];
  for (const [key, list] of map) {
    const first = list[0];
    if (!first) continue;
    groups.push({
      key,
      label: ISSUE_BUSINESS_META[key].label,
      severity: list.some((i) => i.severity === "danger") ? "danger" : "warning",
      shortFix: first.shortFix,
      items: list,
    });
  }
  return groups;
}

function clusterBrokenLinks(items: readonly IssueStoryItem[]): readonly BrokenFileCluster[] {
  const byFile = new Map<string, { routes: string[]; item: IssueStoryItem }>();
  for (const item of items) {
    if (item.visual.kind !== "broken_link") continue;
    const entry = byFile.get(item.visual.left);
    if (entry) {
      if (!entry.routes.includes(item.visual.right)) entry.routes.push(item.visual.right);
    } else {
      byFile.set(item.visual.left, { routes: [item.visual.right], item });
    }
  }
  return [...byFile.entries()]
    .sort((a, b) => b[1].routes.length - a[1].routes.length)
    .map(([file, entry]) => ({ file, routes: entry.routes, item: entry.item }));
}

function BrokenLinksClusterList({
  items,
  onFocusItem,
}: {
  readonly items: readonly IssueStoryItem[];
  readonly onFocusItem: ((item: IssueStoryItem) => void) | undefined;
}) {
  const detail = useCardDetail();
  const clusters = useMemo(() => clusterBrokenLinks(items), [items]);
  const visible = detail.open ? clusters : clusters.slice(0, CARD_CAP);

  return (
    <>
      <ul className="atlas-compact-list">
        {visible.map((cluster) => {
          const shownRoutes = cluster.routes.slice(0, 3);
          const extra = cluster.routes.length - shownRoutes.length;
          return (
            <li key={cluster.file} className="atlas-compact-item">
              <button
                type="button"
                className="atlas-finding-hit"
                disabled={!onFocusItem}
                onClick={() => onFocusItem?.(cluster.item)}
              >
                <div className="atlas-compact-top">
                  <span className="atlas-compact-name">{cluster.file}</span>
                  <span className="atlas-badge-count">{cluster.routes.length}</span>
                </div>
                <div className="atlas-chip-list">
                  {shownRoutes.map((route) => (
                    <span key={route} className="atlas-route-chip">
                      {route}
                    </span>
                  ))}
                  {extra > 0 ? <span className="atlas-compact-more">+{extra} more</span> : null}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {clusters.length > CARD_CAP ? (
        <ShowAll total={clusters.length} shown={visible.length} />
      ) : null}
    </>
  );
}

function TourGroupSection({
  group,
  onFocusItem,
}: {
  readonly group: IssueGroup;
  readonly onFocusItem: ((item: IssueStoryItem) => void) | undefined;
}) {
  const detail = useCardDetail();
  const allBroken = group.items.every((i) => i.visual.kind === "broken_link");
  const visible = detail.open ? group.items : group.items.slice(0, CARD_CAP);

  return (
    <section className="atlas-tour-group">
      <div className="atlas-tour-group-head">
        <span className="atlas-pill" data-tone={group.severity} data-issue={group.key}>
          {group.label}
        </span>
        <span className="atlas-badge-count">{group.items.length}</span>
      </div>
      <div className="atlas-insp-hint">{group.shortFix}</div>
      {allBroken ? (
        <BrokenLinksClusterList items={group.items} onFocusItem={onFocusItem} />
      ) : (
        <>
          <ul className="atlas-compact-list">
            {visible.map((item) => (
              <li key={item.id} className="atlas-compact-item">
                <button
                  type="button"
                  className="atlas-finding-hit"
                  disabled={!onFocusItem}
                  onClick={() => onFocusItem?.(item)}
                >
                  <IssueVisualBlock visual={item.visual} />
                </button>
              </li>
            ))}
          </ul>
          {group.items.length > CARD_CAP ? (
            <ShowAll total={group.items.length} shown={visible.length} />
          ) : null}
        </>
      )}
    </section>
  );
}

export function TourStoryPanel({
  story,
  summary,
  onFocusItem,
}: {
  readonly story: IssueStory;
  readonly summary: string;
  readonly onFocusItem?: ((item: IssueStoryItem) => void) | undefined;
}) {
  const groups = useMemo(() => groupStoryItems(story.items), [story.items]);
  const detail = useCardDetail();
  const shown = detail.open ? groups : groups.slice(0, 1);

  return (
    <div className="atlas-insp-body">
      <p className="atlas-meta">{summary}</p>
      <div className="atlas-story-list">
        {shown.map((group) => (
          <TourGroupSection key={group.key} group={group} onFocusItem={onFocusItem} />
        ))}
      </div>
      {groups.length > 1 ? <ShowAll total={groups.length} shown={shown.length} /> : null}
    </div>
  );
}
