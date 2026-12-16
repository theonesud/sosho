import { useMemo, useState } from "react";
import { ISSUE_BUSINESS_META, type RealIssueKey } from "../model/business-copy";
import type { IssueStory, IssueStoryItem } from "../model/tour";
import { IssueVisualBlock } from "./atlas-inspector-cards";

const GROUP_ROW_CAP = 10;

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
  const byFile = new Map<string, string[]>();
  for (const item of items) {
    if (item.visual.kind !== "broken_link") continue;
    const list = byFile.get(item.visual.left);
    if (list) {
      if (!list.includes(item.visual.right)) list.push(item.visual.right);
    } else {
      byFile.set(item.visual.left, [item.visual.right]);
    }
  }
  return [...byFile.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([file, routes]) => ({ file, routes }));
}

function BrokenLinksClusterList({ items }: { readonly items: readonly IssueStoryItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const clusters = useMemo(() => clusterBrokenLinks(items), [items]);
  const visible = expanded ? clusters : clusters.slice(0, GROUP_ROW_CAP);

  return (
    <>
      <ul className="atlas-compact-list">
        {visible.map((cluster) => {
          const shownRoutes = cluster.routes.slice(0, 3);
          const extra = cluster.routes.length - shownRoutes.length;
          return (
            <li key={cluster.file} className="atlas-compact-item">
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
            </li>
          );
        })}
      </ul>
      {clusters.length > GROUP_ROW_CAP ? (
        <button type="button" className="atlas-clear-btn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer files" : `Show all ${clusters.length} files`}
        </button>
      ) : null}
    </>
  );
}

function TourGroupSection({ group }: { readonly group: IssueGroup }) {
  const [expanded, setExpanded] = useState(false);
  const allBroken = group.items.every((i) => i.visual.kind === "broken_link");
  const visible = expanded ? group.items : group.items.slice(0, GROUP_ROW_CAP);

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
        <BrokenLinksClusterList items={group.items} />
      ) : (
        <>
          <ul className="atlas-compact-list">
            {visible.map((item) => (
              <li key={item.id} className="atlas-compact-item">
                <IssueVisualBlock visual={item.visual} />
              </li>
            ))}
          </ul>
          {group.items.length > GROUP_ROW_CAP ? (
            <button
              type="button"
              className="atlas-clear-btn"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Show less" : `Show all ${group.items.length}`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

export function TourStoryPanel({ story }: { readonly story: IssueStory }) {
  const groups = useMemo(() => groupStoryItems(story.items), [story.items]);

  return (
    <div className="atlas-insp-body">
      {groups.length > 1 ? (
        <div className="atlas-tour-summary">
          {groups.map((g) => (
            <span key={g.key} className="atlas-tooltip-row" data-issue={g.key}>
              <span className="atlas-tooltip-row-dot" aria-hidden="true" />
              <span>
                {g.items.length} {g.label}
              </span>
            </span>
          ))}
        </div>
      ) : null}
      <div className="atlas-story-list">
        {groups.map((group) => (
          <TourGroupSection key={group.key} group={group} />
        ))}
      </div>
    </div>
  );
}
