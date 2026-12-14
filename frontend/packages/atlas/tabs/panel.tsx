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

const ERROR_FILTERS: readonly IssueFilterItem[] = [
  { key: "type_drift", label: "API data mismatch", tone: "danger" },
  { key: "broken_call", label: "Broken API call", tone: "danger" },
  { key: "arch_violations", label: "Architecture violation", tone: "danger" },
  { key: "cycles", label: "Dependency cycle", tone: "danger" },
  { key: "god_modules", label: "Oversized file", tone: "danger" },
  { key: "complexity", label: "High complexity", tone: "danger" },
];

const WARNING_FILTERS: readonly IssueFilterItem[] = [
  { key: "orphan_endpoint", label: "Unused endpoint", tone: "warning" },
  { key: "hotspots", label: "Hotspot", tone: "warning" },
  { key: "duplicates", label: "Duplicate code", tone: "warning" },
  { key: "unused_code", label: "Unused code", tone: "warning" },
  { key: "config_drift", label: "Configuration drift", tone: "warning" },
  { key: "doc_drift", label: "Documentation drift", tone: "warning" },
  { key: "env_drift", label: "Environment variable drift", tone: "warning" },
  { key: "untested", label: "Untested code", tone: "warning" },
  { key: "hidden_coupling", label: "Hidden co-change", tone: "warning" },
];

function FilterGroup({
  title,
  tone,
  items,
  counts,
  activeIssues,
  onToggle,
  action,
}: {
  readonly title: string;
  readonly tone: "danger" | "warning";
  readonly items: readonly IssueFilterItem[];
  readonly counts: Readonly<Record<AtlasIssueKey, number>>;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly onToggle: (key: AtlasIssueKey) => void;
  readonly action?: React.ReactNode;
}) {
  const visible = items.filter((item) => counts[item.key] > 0 || activeIssues.has(item.key));
  if (visible.length === 0 && !action) return null;
  return (
    <div className="atlas-issue-group">
      <div className="atlas-section-label" data-tone={tone}>
        <span>{title}</span>
        {action}
      </div>
      <div className="atlas-view-list">
        {visible.map((item) => {
          const count = counts[item.key];
          const isActive = activeIssues.has(item.key);
          return (
            <button
              key={item.key}
              type="button"
              className="atlas-nav-row"
              aria-pressed={isActive}
              data-active={isActive ? "" : undefined}
              onClick={() => onToggle(item.key)}
            >
              <span className="atlas-unit-name">{item.label}</span>
              <span className="atlas-badge-count" data-tone={count > 0 ? item.tone : undefined}>
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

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
  const summary = useMemo(() => (snapshot ? collectIssueCounts(snapshot) : null), [snapshot]);

  if (!active) return null;

  const clearButton =
    activeIssues.size > 0 ? (
      <button type="button" className="atlas-clear-btn" onClick={clearIssues}>
        Clear
      </button>
    ) : null;

  return (
    <div className="atlas-pane">
      <TextField
        label="Search graph"
        value={query}
        placeholder="Search folder, file, type, function, or variable"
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

      {summary ? (
        <div className="atlas-unit-list">
          <FilterGroup
            title="Errors"
            tone="danger"
            items={ERROR_FILTERS}
            counts={summary.counts}
            activeIssues={activeIssues}
            onToggle={toggleIssue}
            action={clearButton}
          />
          <FilterGroup
            title="Warnings"
            tone="warning"
            items={WARNING_FILTERS}
            counts={summary.counts}
            activeIssues={activeIssues}
            onToggle={toggleIssue}
          />
        </div>
      ) : null}
    </div>
  );
}
