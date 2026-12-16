import { useMemo, useState } from "react";
import { ISSUE_BUSINESS_META, type OverviewGroupKey } from "../model/business-copy";
import { issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { CappedSection } from "./atlas-inspector-cards";

const FILE_CAP = 15;

function shortName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

interface FileSummaryRow {
  readonly file: string;
  readonly metric: string;
  readonly preview: string;
  readonly score: number;
}

function FileRowList({
  rows,
  onFocusNode,
}: {
  readonly rows: readonly FileSummaryRow[];
  readonly onFocusNode: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, FILE_CAP);

  return (
    <>
      <ul className="atlas-compact-list">
        {visible.map((row) => (
          <li key={row.file}>
            <button
              type="button"
              className="atlas-compact-row"
              title={row.file}
              onClick={() => onFocusNode(row.file)}
            >
              <div className="atlas-compact-top">
                <span className="atlas-compact-name">{shortName(row.file)}</span>
                <span className="atlas-badge-count">{row.metric}</span>
              </div>
              {row.preview ? <div className="atlas-compact-sub">{row.preview}</div> : null}
            </button>
          </li>
        ))}
      </ul>
      {rows.length > FILE_CAP ? (
        <button type="button" className="atlas-clear-btn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer files" : `Show all ${rows.length} files`}
        </button>
      ) : null}
    </>
  );
}

export function OverviewIssuesPanel({
  snapshot,
  overviewKey,
  onFocusNode,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly overviewKey: OverviewGroupKey;
  readonly onFocusNode: (id: string) => void;
}) {
  const complexityRows = useMemo(() => {
    if (overviewKey !== "complexity") return [];
    const byFile = new Map<string, { max: number; count: number; names: string[] }>();
    for (const c of snapshot.complexity) {
      const prev = byFile.get(c.file);
      if (prev) {
        prev.max = Math.max(prev.max, c.value);
        prev.count += 1;
        if (prev.names.length < 3 && !prev.names.includes(c.name)) prev.names.push(c.name);
      } else {
        byFile.set(c.file, { max: c.value, count: 1, names: [c.name] });
      }
    }
    return [...byFile.entries()]
      .sort((a, b) => b[1].max - a[1].max)
      .map(([file, info]) => ({
        file,
        score: info.max,
        metric: info.count > 1 ? `max ${info.max} · ${info.count}` : `${info.max}`,
        preview: info.names.join(", "),
      }));
  }, [snapshot.complexity, overviewKey]);

  const untestedRows = useMemo(() => {
    if (overviewKey !== "untested") return [];
    const byFile = new Map<string, { count: number; names: string[] }>();
    for (const u of snapshot.untested) {
      const prev = byFile.get(u.file);
      if (prev) {
        prev.count += 1;
        if (prev.names.length < 3 && !prev.names.includes(u.name)) prev.names.push(u.name);
      } else {
        byFile.set(u.file, { count: 1, names: [u.name] });
      }
    }
    return [...byFile.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([file, info]) => ({
        file,
        score: info.count,
        metric: `${info.count} untested`,
        preview: info.names.join(", "),
      }));
  }, [snapshot.untested, overviewKey]);

  const unusedRows = useMemo(() => {
    if (overviewKey !== "unused_code") return [];
    const byFile = new Map<string, { count: number; names: string[] }>();
    for (const item of [...snapshot.dead_symbols, ...snapshot.test_only]) {
      const prev = byFile.get(item.file);
      if (prev) {
        prev.count += 1;
        if (prev.names.length < 3 && !prev.names.includes(item.name)) prev.names.push(item.name);
      } else {
        byFile.set(item.file, { count: 1, names: [item.name] });
      }
    }
    return [...byFile.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([file, info]) => ({
        file,
        score: info.count,
        metric: `${info.count} unused`,
        preview: info.names.join(", "),
      }));
  }, [snapshot.dead_symbols, snapshot.test_only, overviewKey]);

  if (overviewKey === "complexity") {
    return (
      <div className="atlas-insp-body">
        <div className="atlas-insp-hint">{ISSUE_BUSINESS_META.complexity.shortFix}</div>
        {complexityRows.length === 0 ? (
          <p className="atlas-meta">No high-complexity items found.</p>
        ) : (
          <FileRowList rows={complexityRows} onFocusNode={onFocusNode} />
        )}
      </div>
    );
  }

  if (overviewKey === "untested") {
    return (
      <div className="atlas-insp-body">
        <div className="atlas-insp-hint">{ISSUE_BUSINESS_META.untested.shortFix}</div>
        {untestedRows.length === 0 ? (
          <p className="atlas-meta">No untested code found.</p>
        ) : (
          <FileRowList rows={untestedRows} onFocusNode={onFocusNode} />
        )}
      </div>
    );
  }

  if (overviewKey === "unused_code") {
    return (
      <div className="atlas-insp-body">
        <div className="atlas-insp-hint">{ISSUE_BUSINESS_META.unused_code.shortFix}</div>
        {unusedRows.length === 0 ? (
          <p className="atlas-meta">No unused code found.</p>
        ) : (
          <FileRowList rows={unusedRows} onFocusNode={onFocusNode} />
        )}
      </div>
    );
  }

  const nonSecretEnv = snapshot.env_drift.filter((e) => e.issue !== "public_secret");
  const hasAny =
    snapshot.config_drift.length > 0 || nonSecretEnv.length > 0 || snapshot.doc_drift.length > 0;
  return (
    <div className="atlas-insp-body">
      {!hasAny ? <p className="atlas-meta">No outdated setup or guide items found.</p> : null}
      {snapshot.config_drift.length > 0 ? (
        <CappedSection
          title="Configuration drift"
          hint={ISSUE_BUSINESS_META.config_drift.shortFix}
          items={snapshot.config_drift}
          renderItem={(c) => (
            <li key={`${c.source}:${c.line}:${c.target}`}>
              <button
                type="button"
                className="atlas-compact-row"
                onClick={() => onFocusNode(c.source)}
              >
                <div className="atlas-compact-top">
                  <span className="atlas-compact-name">{shortName(c.source)}</span>
                  <span className="atlas-badge-count">{c.kind}</span>
                </div>
                <div className="atlas-compact-sub">{c.target}</div>
              </button>
            </li>
          )}
        />
      ) : null}
      {nonSecretEnv.length > 0 ? (
        <CappedSection
          title="Environment variable drift"
          hint={ISSUE_BUSINESS_META.env_drift.shortFix}
          items={nonSecretEnv}
          renderItem={(e) => (
            <li key={`${e.issue}:${e.name}:${e.file}:${e.line}`}>
              <button
                type="button"
                className="atlas-compact-row"
                onClick={() => onFocusNode(e.file)}
              >
                <div className="atlas-compact-top">
                  <span className="atlas-compact-name">{e.name}</span>
                  <span className="atlas-badge-count">{issueLabel(e.issue)}</span>
                </div>
                <div className="atlas-compact-sub">{shortName(e.file)}</div>
              </button>
            </li>
          )}
        />
      ) : null}
      {snapshot.doc_drift.length > 0 ? (
        <CappedSection
          title="Documentation drift"
          hint={ISSUE_BUSINESS_META.doc_drift.shortFix}
          items={snapshot.doc_drift}
          renderItem={(d) => (
            <li key={`${d.doc}:${d.line}:${d.target}`}>
              <button
                type="button"
                className="atlas-compact-row"
                onClick={() => onFocusNode(d.doc)}
              >
                <div className="atlas-compact-top">
                  <span className="atlas-compact-name">{shortName(d.doc)}</span>
                  <span className="atlas-badge-count">{d.kind}</span>
                </div>
                <div className="atlas-compact-sub">{d.target}</div>
              </button>
            </li>
          )}
        />
      ) : null}
    </div>
  );
}
