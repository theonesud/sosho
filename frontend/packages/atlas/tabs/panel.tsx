import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { TextField } from "../../../shell/ui/controls";
import { isAtlasRoute } from "../model/route";
import { collectIssueCounts } from "../scene/layout";
import type { AtlasIssueKey, AtlasSeverity } from "../scene/types";
import { useAtlas } from "./atlas-context";

interface IssueFilterItem {
  readonly key: AtlasIssueKey;
  readonly label: string;
  readonly tone: AtlasSeverity;
}

const ISSUE_FILTERS: readonly IssueFilterItem[] = [
  { key: "all_issues", label: "All issues", tone: "danger" },
  { key: "api_contracts", label: "API contracts", tone: "ok" },
  { key: "type_drift", label: "Type drift", tone: "danger" },
  { key: "broken_call", label: "Broken API calls", tone: "danger" },
  { key: "orphan_endpoint", label: "Unused endpoints", tone: "warning" },
  { key: "arch_violations", label: "Architecture rules", tone: "danger" },
  { key: "cycles", label: "Import cycles", tone: "danger" },
  { key: "god_modules", label: "God modules", tone: "danger" },
  { key: "hotspots", label: "Hotspots", tone: "warning" },
  { key: "complexity", label: "Complex or long code", tone: "danger" },
  { key: "duplicates", label: "Duplicate code", tone: "warning" },
  { key: "diagnostics", label: "Lint diagnostics", tone: "warning" },
  { key: "dead_symbols", label: "Dead symbols", tone: "warning" },
  { key: "config_drift", label: "Config drift", tone: "warning" },
  { key: "doc_drift", label: "Doc drift", tone: "warning" },
];

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const {
    state,
    query,
    setQuery,
    activeIssues,
    toggleIssue,
    clearIssues,
    tourIndex,
    tourTotal,
    stepTour,
  } = useAtlas();

  useEffect(() => {
    if (active && !atlasRoute) {
      navigate({ kind: "atlas", node: null });
    }
  }, [active, atlasRoute]);

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const counts = useMemo(() => (snapshot ? collectIssueCounts(snapshot) : null), [snapshot]);

  if (!active) return null;

  return (
    <div className="atlas-pane">
      <TextField
        label="Search graph"
        value={query}
        placeholder="Search folder, file, or symbol"
        onChange={setQuery}
      />

      {snapshot ? (
        <div className="atlas-meta">
          {snapshot.meta.deep ? "Deep scan" : "Fast scan"} ·{" "}
          {formatTimestamp(snapshot.meta.generated_at)}
        </div>
      ) : null}

      {(activeIssues.size > 0 || query.trim().length > 0) && tourTotal > 0 ? (
        <div className="atlas-tour">
          <span className="atlas-tour-count">
            {tourIndex + 1} / {tourTotal}
          </span>
          <div className="atlas-tour-actions">
            <Button type="button" className="atlas-hud-btn" onClick={() => stepTour(-1)}>
              Prev
            </Button>
            <Button type="button" className="atlas-hud-btn" onClick={() => stepTour(1)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {counts ? (
        <div className="atlas-unit-list">
          <div className="atlas-issue-group">
            <div className="atlas-section-label">
              <span>Issues</span>
              {activeIssues.size > 0 ? (
                <button type="button" className="atlas-clear-btn" onClick={clearIssues}>
                  Clear
                </button>
              ) : null}
            </div>
            <div className="atlas-view-list">
              {ISSUE_FILTERS.filter(
                (item) => counts[item.key] > 0 || activeIssues.has(item.key),
              ).map((item) => {
                const count = counts[item.key];
                const isActive = activeIssues.has(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="atlas-nav-row"
                    aria-pressed={isActive}
                    data-active={isActive ? "" : undefined}
                    onClick={() => toggleIssue(item.key)}
                  >
                    <span className="atlas-unit-name">{item.label}</span>
                    <span
                      className="atlas-badge-count"
                      data-tone={count > 0 ? item.tone : undefined}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
