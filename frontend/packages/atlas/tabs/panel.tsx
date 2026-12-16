import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useState } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { TextField } from "../../../shell/ui/controls";
import {
  BUSINESS_GROUPS,
  type BusinessGroupDef,
  FILTER_PRESETS,
  formatFilteredIssuesForAgent,
  healthVerdict,
  ISSUE_BUSINESS_META,
  TECHNICAL_ISSUE_KEYS,
} from "../model/business-copy";
import { isAtlasRoute } from "../model/route";
import { collectIssueCounts } from "../scene/layout";
import type { AtlasIssueKey } from "../scene/types";
import { useAtlas } from "./atlas-context";

function ExportAgentButton({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <button
      type="button"
      className="atlas-copy-btn"
      data-copied={copied ? "" : undefined}
      onClick={handleCopy}
    >
      {copied ? "Copied prompt" : "Copy all in category"}
    </button>
  );
}

function BusinessGroup({
  group,
  counts,
  activeIssues,
  onToggle,
  action,
}: {
  readonly group: BusinessGroupDef;
  readonly counts: Readonly<Record<AtlasIssueKey, number>>;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly onToggle: (key: AtlasIssueKey) => void;
  readonly action?: React.ReactNode;
}) {
  const visible = group.items.filter((key) => counts[key] > 0 || activeIssues.has(key));
  if (visible.length === 0 && !action) return null;
  return (
    <div className="atlas-issue-group">
      <div className="atlas-section-label">
        <span>{group.title}</span>
        {action}
      </div>
      <div className="atlas-view-list">
        {visible.map((key) => {
          const meta = ISSUE_BUSINESS_META[key];
          const count = counts[key];
          const isActive = activeIssues.has(key);
          return (
            <button
              key={key}
              type="button"
              className="atlas-nav-row"
              aria-pressed={isActive}
              data-active={isActive ? "" : undefined}
              onClick={() => onToggle(key)}
            >
              <span className="atlas-issue-text">
                <span className="atlas-unit-name">{meta.label}</span>
                <span className="atlas-filter-sub">{meta.subtitle}</span>
              </span>
              <span className="atlas-badge-count" data-tone={count > 0 ? meta.tone : undefined}>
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
    setIssues,
    clearIssues,
    startTour,
    setShowTechnical,
  } = useAtlas();

  useEffect(() => {
    if (active && !atlasRoute) {
      navigate({ kind: "atlas", node: null });
    }
  }, [active, atlasRoute]);

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const summary = useMemo(() => (snapshot ? collectIssueCounts(snapshot) : null), [snapshot]);
  const exportText = useMemo(
    () => (snapshot ? formatFilteredIssuesForAgent(snapshot, activeIssues, query) : ""),
    [snapshot, activeIssues, query],
  );

  if (!active) return null;

  const verdict = summary ? healthVerdict(summary.errors, summary.warnings) : null;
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

      {snapshot && summary && verdict ? (
        <div className="atlas-health-card">
          <div className="atlas-finding-top">
            <span className="atlas-pill" data-tone={verdict.tone}>
              {verdict.label}
            </span>
          </div>
          <div className="atlas-meta">
            {summary.errors} {summary.errors === 1 ? "blocker" : "blockers"} · {summary.warnings}{" "}
            {summary.warnings === 1 ? "warning" : "warnings"}
          </div>
          <div className="atlas-meta">
            {snapshot.meta.deep ? "Deep scan" : "Fast scan"} ·{" "}
            {formatTimestamp(snapshot.meta.generated_at)}
          </div>
          <div className="atlas-health-actions">
            <Button type="button" className="atlas-hud-btn" onClick={startTour}>
              Start issue tour
            </Button>
            <ExportAgentButton text={exportText} />
          </div>
        </div>
      ) : null}

      {summary ? (
        <div className="atlas-presets">
          {FILTER_PRESETS.map((preset) => {
            const isActive =
              preset.keys.length === activeIssues.size &&
              preset.keys.every((k) => activeIssues.has(k));
            return (
              <button
                key={preset.id}
                type="button"
                className="atlas-preset-btn"
                data-active={isActive ? "" : undefined}
                onClick={() => (isActive ? clearIssues() : setIssues(preset.keys))}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {summary ? (
        <div className="atlas-unit-list">
          {BUSINESS_GROUPS.map((group, idx) => (
            <BusinessGroup
              key={group.key}
              group={group}
              counts={summary.counts}
              activeIssues={activeIssues}
              onToggle={toggleIssue}
              action={idx === 0 ? clearButton : undefined}
            />
          ))}
          <details
            className="atlas-tech-drawer"
            onToggle={(e) => setShowTechnical(e.currentTarget.open)}
          >
            <summary>All technical checks</summary>
            <div className="atlas-view-list">
              {TECHNICAL_ISSUE_KEYS.map((key) => {
                const meta = ISSUE_BUSINESS_META[key];
                const count = summary.counts[key];
                const isActive = activeIssues.has(key);
                return (
                  <button
                    key={key}
                    type="button"
                    className="atlas-nav-row"
                    aria-pressed={isActive}
                    data-active={isActive ? "" : undefined}
                    onClick={() => toggleIssue(key)}
                  >
                    <span className="atlas-issue-text">
                      <span className="atlas-unit-name">{meta.label}</span>
                      <span className="atlas-filter-sub">{meta.subtitle}</span>
                    </span>
                    <span className="atlas-badge-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
