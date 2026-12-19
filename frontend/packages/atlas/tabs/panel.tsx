import { useEffect, useMemo, useState } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { BUSINESS_GROUPS, OVERVIEW_GROUPS } from "../model/business-copy";
import { isAtlasRoute } from "../model/route";
import { formatRelativeTime } from "../model/snapshot-diff";
import {
  countOverviewIssues,
  countTourStopsByCategory,
  formatTourPromptForAgent,
} from "../model/tour";
import { useAtlas } from "./atlas-context";
import { PanelProjects } from "./panel-projects";

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const {
    state,
    repos,
    activeRepoId,
    commits,
    activeCommitSha,
    selectCommit,
    activeCategory,
    selectCategory,
    activeOverview,
    selectOverview,
  } = useAtlas();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (active && !atlasRoute) {
      navigate({ kind: "atlas", node: null });
    }
  }, [active, atlasRoute]);

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const counts = useMemo(() => (snapshot ? countTourStopsByCategory(snapshot) : null), [snapshot]);
  const overviewCounts = useMemo(
    () => (snapshot ? countOverviewIssues(snapshot) : null),
    [snapshot],
  );
  const currentRepoId = activeRepoId ?? repos[0]?.id ?? "";
  const currentRepo = repos.find((r) => r.id === currentRepoId) ?? repos[0] ?? null;
  const repoMeta = currentRepo
    ? { name: currentRepo.name, path: currentRepo.path, graphPath: currentRepo.graph_path }
    : null;
  const promptText = useMemo(
    () =>
      snapshot ? formatTourPromptForAgent(snapshot, activeCategory, activeOverview, repoMeta) : "",
    [snapshot, activeCategory, activeOverview, repoMeta],
  );

  if (!active) return null;

  const handleCopy = () => {
    if (!promptText) return;
    void navigator.clipboard?.writeText(promptText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="atlas-pane">
      <PanelProjects />

      {counts ? (
        <>
          <div className="atlas-section-label">Guided tour</div>
          <div className="atlas-view-list">
            {BUSINESS_GROUPS.map((group) => {
              const count = counts[group.key];
              const isActive = activeCategory === group.key;
              return (
                <button
                  key={group.key}
                  type="button"
                  className="atlas-nav-row"
                  aria-pressed={isActive}
                  data-active={isActive ? "" : undefined}
                  data-accent={group.key}
                  onClick={() => selectCategory(group.key)}
                >
                  <span className="atlas-dot" data-accent={group.key} aria-hidden="true" />
                  <span className="atlas-unit-name">{group.title}</span>
                  <span
                    className="atlas-badge-count"
                    data-tone={count > 0 ? group.tone : undefined}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          {overviewCounts ? (
            <>
              <div className="atlas-section-label">Overview highlights</div>
              <div className="atlas-view-list">
                {OVERVIEW_GROUPS.map((group) => {
                  const count = overviewCounts[group.key];
                  const isActive = activeOverview === group.key;
                  return (
                    <button
                      key={group.key}
                      type="button"
                      className="atlas-nav-row"
                      aria-pressed={isActive}
                      data-active={isActive ? "" : undefined}
                      data-accent={group.key}
                      onClick={() => selectOverview(group.key)}
                    >
                      <span className="atlas-dot" data-accent={group.key} aria-hidden="true" />
                      <span className="atlas-unit-name">{group.title}</span>
                      <span
                        className="atlas-badge-count"
                        data-tone={count > 0 ? group.tone : undefined}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
          <button
            type="button"
            className="atlas-sidebar-copy"
            data-copied={copied ? "" : undefined}
            onClick={handleCopy}
          >
            {copied ? "Copied fix prompt" : "Copy agent fix prompt"}
          </button>
          {commits.length > 0 ? (
            <div className="atlas-snapshots-section">
              <div className="atlas-snapshots-header">
                <span className="atlas-section-label">History</span>
              </div>
              <div className="atlas-snapshot-list">
                {commits.map((commit) => {
                  const isSelected =
                    activeCommitSha === null ? commit.is_head : activeCommitSha === commit.id;
                  const rel = formatRelativeTime(commit.committed_at);
                  const sub = [commit.short_sha, rel].filter(Boolean).join(" · ");
                  return (
                    <button
                      key={commit.id}
                      type="button"
                      className="atlas-nav-row"
                      aria-pressed={isSelected}
                      data-active={isSelected ? "" : undefined}
                      title={`${commit.id}\n${commit.subject}`}
                      onClick={() => selectCommit(commit.is_head ? null : commit.id)}
                    >
                      <span className="atlas-snap-meta">
                        <span className="atlas-unit-name">{commit.subject}</span>
                        <span className="atlas-snap-sub">{sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
