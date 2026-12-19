import { useEffect, useMemo, useRef, useState } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { IconTip } from "../../../shell/ui/primitives";
import { BUSINESS_GROUPS, OVERVIEW_GROUPS } from "../model/business-copy";
import { buildFixFirst } from "../model/fix-first";
import { isAtlasRoute } from "../model/route";
import { formatRelativeTime } from "../model/snapshot-diff";
import {
  countOverviewIssues,
  countTourSeverities,
  countTourStopsByCategory,
  formatTourPromptForAgent,
} from "../model/tour";
import { useAtlas } from "./atlas-context";
import { RepoSwitcher } from "./repo-switcher";

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const {
    state,
    repos,
    activeRepoId,
    commits,
    commitsHasMore,
    commitsLoading,
    commitsError,
    commitQuery,
    setCommitQuery,
    loadMoreCommits,
    pinnedCommit,
    activeCommitSha,
    selectCommit,
    activeCategory,
    selectCategory,
    activeOverview,
    selectOverview,
    hoverCategory,
    hoverOverview,
    refresh,
    refreshing,
    switchingCommit,
  } = useAtlas();
  const [copied, setCopied] = useState(false);
  const [searchText, setSearchText] = useState(commitQuery);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const historyCommits = useMemo(() => {
    const selected = activeCommitSha === null ? null : (pinnedCommit ?? null);
    if (!selected || selected.id !== activeCommitSha || commits.some((c) => c.id === selected.id)) {
      return commits;
    }
    return [selected, ...commits];
  }, [commits, pinnedCommit, activeCommitSha]);

  useEffect(() => {
    if (searchText.trim() === commitQuery.trim()) return;
    const timer = window.setTimeout(() => setCommitQuery(searchText), 300);
    return () => window.clearTimeout(timer);
  }, [searchText, commitQuery, setCommitQuery]);

  useEffect(() => {
    if (commitQuery === "") setSearchText("");
  }, [commitQuery]);

  const canLoadMore = commitsHasMore && !commitsLoading && !commitsError;
  useEffect(() => {
    const node = sentinelRef.current;
    if (!canLoadMore || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMoreCommits();
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoadMore, loadMoreCommits]);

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
  const severities = useMemo(() => (snapshot ? countTourSeverities(snapshot) : null), [snapshot]);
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

  const fixFirst = useMemo(
    () => (counts ? buildFixFirst(BUSINESS_GROUPS, counts) : null),
    [counts],
  );
  const healthRows = useMemo(
    () =>
      overviewCounts
        ? OVERVIEW_GROUPS.map((group) => ({ ...group, count: overviewCounts[group.key] }))
        : null,
    [overviewCounts],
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
      <div className="atlas-pane-head">
        <RepoSwitcher />
        {switchingCommit ? (
          <span className="atlas-pill" data-tone="info" role="status">
            Loading
          </span>
        ) : null}
        <IconTip
          icon="refresh"
          label={refreshing ? "Scanning" : "Scan again"}
          disabled={refreshing}
          onClick={refresh}
        />
      </div>
      {fixFirst && healthRows ? (
        <>
          <div className="atlas-panel-scroll">
            <div className="atlas-section-label">Fix first</div>
            <div className="atlas-view-list">
              {fixFirst.rows.map((row) => {
                const isActive = activeCategory === row.key;
                return (
                  <button
                    key={row.key}
                    type="button"
                    className="atlas-nav-row"
                    aria-pressed={isActive}
                    data-active={isActive ? "" : undefined}
                    data-accent={row.key}
                    title={`${row.count} ${row.count === 1 ? "group" : "groups"}`}
                    onClick={() => selectCategory(row.key)}
                    onMouseEnter={() => hoverCategory(row.key)}
                    onMouseLeave={() => hoverCategory(null)}
                    onFocus={() => hoverCategory(row.key)}
                    onBlur={() => hoverCategory(null)}
                  >
                    <span className="atlas-dot" data-accent={row.key} aria-hidden="true" />
                    <span className="atlas-unit-name">{row.title}</span>
                    <span className="atlas-badge-count" data-tone={row.tone}>
                      {row.count}
                    </span>
                  </button>
                );
              })}
              {fixFirst.emptyTitles.length > 0 ? (
                <p className="atlas-nothing" title={fixFirst.emptyTitles.join(", ")}>
                  Nothing found
                  {fixFirst.rows.length > 0 ? ` in ${fixFirst.emptyTitles.length} more` : ""}
                </p>
              ) : null}
            </div>
            <div className="atlas-section-label">
              Health
              {severities ? (
                <span className="atlas-health-counts">
                  <span className="atlas-badge-count" data-tone="danger">
                    {severities.errors} {severities.errors === 1 ? "error" : "errors"}
                  </span>
                  <span className="atlas-badge-count" data-tone="warning">
                    {severities.warnings} {severities.warnings === 1 ? "warning" : "warnings"}
                  </span>
                </span>
              ) : null}
            </div>
            <div className="atlas-view-list">
              {healthRows.map((row) => {
                const isActive = activeOverview === row.key;
                return (
                  <button
                    key={row.key}
                    type="button"
                    className="atlas-nav-row"
                    aria-pressed={isActive}
                    data-active={isActive ? "" : undefined}
                    data-accent={row.key}
                    onClick={() => selectOverview(row.key)}
                    onMouseEnter={() => hoverOverview(row.key)}
                    onMouseLeave={() => hoverOverview(null)}
                    onFocus={() => hoverOverview(row.key)}
                    onBlur={() => hoverOverview(null)}
                  >
                    <span className="atlas-dot" data-accent={row.key} aria-hidden="true" />
                    <span className="atlas-unit-name">{row.title}</span>
                    <span
                      className="atlas-badge-count"
                      data-tone={row.count > 0 ? row.tone : undefined}
                    >
                      {row.count}
                    </span>
                  </button>
                );
              })}
            </div>
            {historyCommits.length > 0 || commitQuery !== "" || commitsLoading || commitsError ? (
              <>
                <div className="atlas-section-label">History</div>
                <input
                  type="search"
                  className="atlas-history-search"
                  placeholder="Search by message or id"
                  aria-label="Search history"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                />
                <ol className="atlas-timeline">
                  {historyCommits.map((commit) => {
                    const isSelected =
                      activeCommitSha === null ? commit.is_head : activeCommitSha === commit.id;
                    const rel = formatRelativeTime(commit.committed_at);
                    return (
                      <li key={commit.id} className="atlas-timeline-item">
                        <button
                          type="button"
                          className="atlas-timeline-row"
                          aria-pressed={isSelected}
                          data-active={isSelected ? "" : undefined}
                          title={`${commit.id}\n${commit.subject}`}
                          onClick={() => selectCommit(commit.is_head ? null : commit.id)}
                        >
                          <span className="atlas-timeline-dot" aria-hidden="true" />
                          <span className="atlas-timeline-subject">{commit.subject}</span>
                          <span className="atlas-timeline-meta">
                            {[commit.short_sha, rel].filter(Boolean).join(" · ")}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
                {commitsError ? (
                  <div className="atlas-history-status" role="alert">
                    <span>{commitsError}</span>
                    <button type="button" className="atlas-history-retry" onClick={loadMoreCommits}>
                      Retry
                    </button>
                  </div>
                ) : commitsLoading ? (
                  <div className="atlas-history-status" role="status">
                    Loading history...
                  </div>
                ) : historyCommits.length === 0 ? (
                  <div className="atlas-history-status">No matching commits.</div>
                ) : commitsHasMore ? (
                  <div ref={sentinelRef} className="atlas-history-sentinel" aria-hidden="true" />
                ) : null}
              </>
            ) : null}
          </div>
          <button
            type="button"
            className="atlas-sidebar-copy atlas-panel-copy"
            data-copied={copied ? "" : undefined}
            onClick={handleCopy}
          >
            {copied ? "Copied fix prompt" : "Copy agent fix prompt"}
          </button>
        </>
      ) : null}
    </div>
  );
}
