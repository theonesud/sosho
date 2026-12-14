import { Button } from "@ui-sdk/react/button";
import { useMemo, useState } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import {
  countBucketFindings,
  type FindingsBucket,
  type FindingsIndex,
  findingsForNode,
  matchingCyclesForEdge,
  matchingHiddenCouplingForEdge,
} from "../model/findings-index";
import { canonicalKindLabel, isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onFrameNode: (id: string) => void;
  readonly onClose: () => void;
}

const DEFAULT_CAP = 12;

function CopyButton({
  value,
  label = "Copy",
}: {
  readonly value: string;
  readonly label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <button
      type="button"
      className="atlas-copy-btn"
      data-copied={copied ? "" : undefined}
      onClick={handleCopy}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

function Section({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="atlas-insp-section">
      <div className="atlas-insp-head">
        <span>{title}</span>
        {count === undefined ? null : <span className="atlas-badge-count">{count}</span>}
      </div>
      {children}
    </section>
  );
}

function CappedSection<T>({
  title,
  items,
  renderItem,
}: {
  readonly title: string;
  readonly items: readonly T[];
  readonly renderItem: (item: T, idx: number) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const visible = expanded ? items : items.slice(0, DEFAULT_CAP);
  const truncated = items.length > DEFAULT_CAP;
  return (
    <Section title={title} count={items.length}>
      <ul className="atlas-finding-list">{visible.map(renderItem)}</ul>
      {truncated ? (
        <div className="atlas-insp-more">
          <span className="atlas-insp-cap-note">
            Showing {visible.length} of {items.length}
          </span>
          <button
            type="button"
            className="atlas-clear-btn"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "Show less" : "Show all"}
          </button>
        </div>
      ) : null}
    </Section>
  );
}

interface SectionEntry {
  readonly key: AtlasIssueKey;
  readonly node: React.ReactNode;
}

function buildErrorSections(options: {
  readonly bucket: FindingsBucket;
  readonly file: string | undefined;
  readonly onFocusNode: (id: string) => void;
}): SectionEntry[] {
  const { bucket, file, onFocusNode } = options;
  const sections: SectionEntry[] = [];

  if (bucket.typeDrift.length > 0) {
    sections.push({
      key: "type_drift",
      node: (
        <CappedSection
          key="type_drift"
          title="API data mismatch"
          items={bucket.typeDrift}
          renderItem={(t) => {
            const localLine = t.b_file === file ? t.b_line : t.f_line;
            const localFile = t.b_file === file ? t.b_file : t.f_file;
            const otherFile = t.b_file === file ? t.f_file : t.b_file;
            return (
              <li
                key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_file}:${t.b_line}:${t.f_file}:${t.f_line}`}
                className="atlas-finding"
              >
                <div className="atlas-finding-top">
                  <span
                    className="atlas-pill"
                    data-tone={isRealTypeDrift(t.issue) ? "danger" : "warning"}
                  >
                    {issueLabel(t.issue)}
                  </span>
                  <CopyButton value={`${localFile}:${localLine}`} />
                </div>
                <span className="mono">
                  {t.method ?? "ANY"} {t.path_norm} · {t.field}
                </span>
                <span className="mono">
                  {t.b_file}:{t.b_line} / {t.f_file}:{t.f_line}
                </span>
                <span>{t.detail}</span>
                {otherFile && otherFile !== file ? (
                  <button
                    type="button"
                    className="atlas-clear-btn atlas-finding-focus"
                    onClick={() => onFocusNode(otherFile)}
                  >
                    Jump to {otherFile}
                  </button>
                ) : null}
              </li>
            );
          }}
        />
      ),
    });
  }

  if (bucket.brokenCalls.length > 0) {
    sections.push({
      key: "broken_call",
      node: (
        <CappedSection
          key="broken_call"
          title="Broken API calls"
          items={bucket.brokenCalls}
          renderItem={(b) => (
            <li key={`${b.method}:${b.path_norm}:${b.file}:${b.line}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="danger">
                  Broken API call
                </span>
                <CopyButton value={`${b.file}:${b.line}`} />
              </div>
              <span className="mono">
                {b.method ?? "ANY"} {b.path_norm} at {b.file}:{b.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.archViolations.length > 0) {
    sections.push({
      key: "arch_violations",
      node: (
        <CappedSection
          key="arch_violations"
          title="Architecture violations"
          items={bucket.archViolations}
          renderItem={(a) => {
            const other = a.src === file ? a.dst : a.src;
            return (
              <li key={`${a.rule}:${a.src}:${a.line}:${a.dst}`} className="atlas-finding">
                <div className="atlas-finding-top">
                  <span className="atlas-pill" data-tone="danger">
                    {issueLabel(a.rule)}
                  </span>
                  <CopyButton value={`${a.src}:${a.line}`} />
                </div>
                <span className="mono">
                  {a.src}:{a.line} → {a.dst}
                </span>
                <span>{a.detail}</span>
                {other && other !== file ? (
                  <button
                    type="button"
                    className="atlas-clear-btn atlas-finding-focus"
                    onClick={() => onFocusNode(other)}
                  >
                    Jump to {other}
                  </button>
                ) : null}
              </li>
            );
          }}
        />
      ),
    });
  }

  if (bucket.cycles.length > 0) {
    sections.push({
      key: "cycles",
      node: (
        <CappedSection
          key="cycles"
          title="Dependency cycles"
          items={bucket.cycles}
          renderItem={(c) => (
            <li key={c.cycle} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="danger">
                  Dependency cycle ({c.length})
                </span>
                {file ? <CopyButton value={file} /> : null}
              </div>
              <span className="mono">{c.cycle}</span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.complexity.length > 0) {
    sections.push({
      key: "complexity",
      node: (
        <CappedSection
          key="complexity"
          title="High complexity"
          items={bucket.complexity}
          renderItem={(c) => (
            <li key={`${c.issue}:${c.file}:${c.line}:${c.name}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="danger">
                  {issueLabel(c.issue)} ({c.value})
                </span>
                <CopyButton value={`${c.file}:${c.line}`} />
              </div>
              <span className="mono">
                {c.name} at {c.file}:{c.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  return sections;
}

function buildWarningSections(options: {
  readonly bucket: FindingsBucket;
  readonly file: string | undefined;
  readonly isFolder: boolean;
  readonly onFocusNode: (id: string) => void;
}): SectionEntry[] {
  const { bucket, file, isFolder, onFocusNode } = options;
  const sections: SectionEntry[] = [];

  if (bucket.orphanEndpoints.length > 0) {
    sections.push({
      key: "orphan_endpoint",
      node: (
        <CappedSection
          key="orphan_endpoint"
          title="Unused endpoints"
          items={bucket.orphanEndpoints}
          renderItem={(u) => (
            <li key={`${u.method}:${u.path_norm}:${u.file}:${u.line}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  Unused endpoint
                </span>
                <CopyButton value={`${u.file}:${u.line}`} />
              </div>
              <span className="mono">
                {u.method ?? "ANY"} {u.path_norm} at {u.file}:{u.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (isFolder && bucket.hotspots.length > 0) {
    sections.push({
      key: "hotspots",
      node: (
        <CappedSection
          key="hotspots"
          title="Hotspots"
          items={bucket.hotspots}
          renderItem={(h) => (
            <li key={h.path} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  Hotspot
                </span>
                <CopyButton value={h.path} />
              </div>
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => onFocusNode(h.path)}
              >
                {h.path} ({h.commits} commits)
              </button>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.duplicates.length > 0) {
    sections.push({
      key: "duplicates",
      node: (
        <CappedSection
          key="duplicates"
          title="Duplicate code"
          items={bucket.duplicates}
          renderItem={(d) => {
            const localStart = d.file_a === file ? d.start_a : d.start_b;
            const localFile = d.file_a === file ? d.file_a : d.file_b;
            const other = d.file_a === file ? d.file_b : d.file_a;
            return (
              <li key={d.clone_id} className="atlas-finding">
                <div className="atlas-finding-top">
                  <span className="atlas-pill" data-tone="warning">
                    Duplicate ({d.lines} lines)
                  </span>
                  <CopyButton value={`${localFile}:${localStart}`} />
                </div>
                <span className="mono">
                  {d.file_a}:{d.start_a}-{d.end_a} ↔ {d.file_b}:{d.start_b}-{d.end_b}
                </span>
                {other && other !== file ? (
                  <button
                    type="button"
                    className="atlas-clear-btn atlas-finding-focus"
                    onClick={() => onFocusNode(other)}
                  >
                    Jump to {other}
                  </button>
                ) : null}
              </li>
            );
          }}
        />
      ),
    });
  }

  const unusedItems = [
    ...bucket.deadSymbols.map((s) => ({ ...s, testOnly: false })),
    ...bucket.testOnly.map((t) => ({
      ...t,
      symbol: `${t.file}:${t.line}:${t.name}`,
      testOnly: true,
    })),
  ];
  if (unusedItems.length > 0) {
    sections.push({
      key: "unused_code",
      node: (
        <CappedSection
          key="unused_code"
          title="Unused code"
          items={unusedItems}
          renderItem={(item) => (
            <li
              key={`${item.testOnly ? "test" : "dead"}:${item.symbol}:${item.file}:${item.line}`}
              className="atlas-finding"
            >
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  {item.testOnly ? "tests only" : "Unused code"}
                </span>
                <CopyButton value={`${item.file}:${item.line}`} />
              </div>
              <span className="mono">
                {item.kind} {item.name} at {item.file}:{item.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.envDrift.length > 0) {
    sections.push({
      key: "env_drift",
      node: (
        <CappedSection
          key="env_drift"
          title="Environment variable drift"
          items={bucket.envDrift}
          renderItem={(e) => (
            <li key={`${e.issue}:${e.name}:${e.file}:${e.line}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  {issueLabel(e.issue)}
                </span>
                <CopyButton value={`${e.file}:${e.line}`} />
              </div>
              <span className="mono">
                {e.name} at {e.file}:{e.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.untested.length > 0) {
    sections.push({
      key: "untested",
      node: (
        <CappedSection
          key="untested"
          title="Untested code"
          items={bucket.untested}
          renderItem={(u) => (
            <li key={`${u.file}:${u.line}:${u.name}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  Untested code
                </span>
                <CopyButton value={`${u.file}:${u.line}`} />
              </div>
              <span className="mono">
                {u.kind} {u.name} at {u.file}:{u.line}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.hiddenCoupling.length > 0) {
    sections.push({
      key: "hidden_coupling",
      node: (
        <CappedSection
          key="hidden_coupling"
          title="Hidden co-change"
          items={bucket.hiddenCoupling}
          renderItem={(h) => {
            const other = h.file_a === file ? h.file_b : h.file_a;
            return (
              <li key={`${h.file_a}:${h.file_b}`} className="atlas-finding">
                <div className="atlas-finding-top">
                  <span className="atlas-pill" data-tone="warning">
                    {h.shared_commits} shared commits ({Math.round(h.coupling_score * 100)}%)
                  </span>
                  <CopyButton value={other} />
                </div>
                <span className="mono">
                  {h.file_a} ↔ {h.file_b}
                </span>
                {other && other !== file ? (
                  <button
                    type="button"
                    className="atlas-clear-btn atlas-finding-focus"
                    onClick={() => onFocusNode(other)}
                  >
                    Jump to {other}
                  </button>
                ) : null}
              </li>
            );
          }}
        />
      ),
    });
  }

  if (bucket.configDrift.length > 0) {
    sections.push({
      key: "config_drift",
      node: (
        <CappedSection
          key="config_drift"
          title="Configuration drift"
          items={bucket.configDrift}
          renderItem={(c) => (
            <li key={`${c.source}:${c.line}:${c.target}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  {c.kind}
                </span>
                <CopyButton value={`${c.source}:${c.line}`} />
              </div>
              <span className="mono">
                {c.source}:{c.line} → {c.target}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.docDrift.length > 0) {
    sections.push({
      key: "doc_drift",
      node: (
        <CappedSection
          key="doc_drift"
          title="Documentation drift"
          items={bucket.docDrift}
          renderItem={(d) => (
            <li key={`${d.doc}:${d.line}:${d.target}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  {d.kind}
                </span>
                <CopyButton value={`${d.doc}:${d.line}`} />
              </div>
              <span className="mono">
                {d.doc}:{d.line} → {d.target}
              </span>
            </li>
          )}
        />
      ),
    });
  }

  return sections;
}

function NodeDetails({
  findingsIndex,
  activeIssues,
  node,
  nodeTitles,
  onFocusNode,
}: {
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly node: AtlasGraphNode;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
}) {
  const file = node.filePath;
  const isFolder = node.kind === "folder";
  const isSymbol = node.kind === "type" || node.kind === "function" || node.kind === "variable";
  const mod = file ? findingsIndex.moduleByFile.get(file) : undefined;
  const spot = file ? findingsIndex.byFile.get(file)?.hotspots[0] : undefined;

  const { primary, otherFile } = useMemo(
    () => findingsForNode(findingsIndex, node),
    [findingsIndex, node],
  );

  const errorSections = buildErrorSections({ bucket: primary, file, onFocusNode });
  const warningSections = buildWarningSections({ bucket: primary, file, isFolder, onFocusNode });
  const allSections = [...errorSections, ...warningSections];
  const pinnedSections = allSections.filter((s) => activeIssues.has(s.key));
  const restSections = allSections.filter((s) => !activeIssues.has(s.key));
  const otherSections = otherFile
    ? [
        ...buildErrorSections({ bucket: otherFile, file, onFocusNode }),
        ...buildWarningSections({ bucket: otherFile, file, isFolder: false, onFocusNode }),
      ]
    : [];

  const copyTarget = file
    ? isSymbol && node.line !== undefined
      ? `${file}:${node.line}`
      : file
    : null;

  return (
    <div className="atlas-insp-body">
      <div className="atlas-insp-meta">
        {node.parentId ? (
          <button
            type="button"
            className="atlas-clear-btn atlas-insp-parent"
            onClick={() => {
              if (node.parentId) onFocusNode(node.parentId);
            }}
          >
            ↑ {nodeTitles.get(node.parentId) ?? node.parentId}
          </button>
        ) : null}
        <div className="atlas-finding-top">
          <span>{node.subtitle}</span>
          {mod?.god ? (
            <span className="atlas-pill" data-tone="danger">
              Oversized file
            </span>
          ) : null}
        </div>
        {file ? (
          <div className="atlas-finding-top">
            <span className="mono">
              {file}
              {isSymbol && node.line !== undefined
                ? `:${node.line}-${node.endLine ?? node.line}`
                : ""}
            </span>
            {copyTarget ? <CopyButton value={copyTarget} /> : null}
          </div>
        ) : null}
        {mod?.god ? (
          <div>
            {mod.loc} lines · {mod.fan_in} inbound · {mod.fan_out} outbound
          </div>
        ) : null}
        {spot && !isSymbol ? (
          <div>
            Hotspot · {spot.commits} commits · {spot.cov_hits} coverage hits
          </div>
        ) : null}
      </div>

      {pinnedSections.map((s) => s.node)}
      {restSections.map((s) => s.node)}

      {otherSections.length > 0 && otherFile ? (
        <details className="atlas-insp-details">
          <summary>Other findings in file ({countBucketFindings(otherFile)})</summary>
          <div className="atlas-insp-details-body">{otherSections.map((s) => s.node)}</div>
        </details>
      ) : null}
    </div>
  );
}

function EdgeDetails({
  snapshot,
  edge,
  nodeTitles,
  onFocusNode,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly edge: AtlasGraphEdge;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
}) {
  const fromFile = edge.from.startsWith("sym:")
    ? (edge.from.split(":")[1] ?? edge.from)
    : edge.from;
  const toFile = edge.to.startsWith("sym:") ? (edge.to.split(":")[1] ?? edge.to) : edge.to;

  const matchingTypeDrift = snapshot.type_drift.filter(
    (t) =>
      (t.f_file === fromFile && t.b_file === toFile) ||
      (t.b_file === fromFile && t.f_file === toFile),
  );
  const matchingArch = snapshot.arch_violations.filter(
    (a) => a.src === fromFile && a.dst === toFile,
  );
  const matchingCycles = matchingCyclesForEdge(snapshot, fromFile, toFile);
  const matchingDups = snapshot.duplicates.filter(
    (d) =>
      (d.file_a === fromFile && d.file_b === toFile) ||
      (d.file_b === fromFile && d.file_a === toFile),
  );
  const matchingHidden = matchingHiddenCouplingForEdge(snapshot, fromFile, toFile);

  return (
    <div className="atlas-insp-body">
      <div className="atlas-insp-meta">
        <button type="button" className="atlas-insp-link" onClick={() => onFocusNode(edge.from)}>
          From: {nodeTitles.get(edge.from) ?? edge.from}
        </button>
        <button type="button" className="atlas-insp-link" onClick={() => onFocusNode(edge.to)}>
          To: {nodeTitles.get(edge.to) ?? edge.to}
        </button>
        <div>{edge.detail}</div>
      </div>

      {matchingTypeDrift.length > 0 ? (
        <CappedSection
          title="API data mismatches"
          items={matchingTypeDrift}
          renderItem={(t) => (
            <li
              key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_line}:${t.f_line}`}
              className="atlas-finding"
            >
              <div className="atlas-finding-top">
                <span
                  className="atlas-pill"
                  data-tone={isRealTypeDrift(t.issue) ? "danger" : "warning"}
                >
                  {issueLabel(t.issue)}
                </span>
                <CopyButton value={`${t.f_file}:${t.f_line}`} />
              </div>
              <span className="mono">
                {t.method ?? "ANY"} {t.path_norm} · {t.field}
              </span>
              <span>{t.detail}</span>
            </li>
          )}
        />
      ) : null}

      {matchingArch.length > 0 ? (
        <CappedSection
          title="Architecture violations"
          items={matchingArch}
          renderItem={(a) => (
            <li key={`${a.rule}:${a.src}:${a.line}:${a.dst}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="danger">
                  {issueLabel(a.rule)}
                </span>
                <CopyButton value={`${a.src}:${a.line}`} />
              </div>
              <span>{a.detail}</span>
            </li>
          )}
        />
      ) : null}

      {matchingCycles.length > 0 ? (
        <CappedSection
          title="Dependency cycles"
          items={matchingCycles}
          renderItem={(c) => (
            <li key={c.cycle} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="danger">
                  Dependency cycle ({c.length})
                </span>
                <CopyButton value={fromFile} />
              </div>
              <span className="mono">{c.cycle}</span>
            </li>
          )}
        />
      ) : null}

      {matchingDups.length > 0 ? (
        <CappedSection
          title="Duplicate code"
          items={matchingDups}
          renderItem={(d) => (
            <li key={d.clone_id} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  Duplicate ({d.lines} lines)
                </span>
                <CopyButton value={`${d.file_a}:${d.start_a}`} />
              </div>
              <span className="mono">
                {d.file_a}:{d.start_a}-{d.end_a} ↔ {d.file_b}:{d.start_b}-{d.end_b}
              </span>
            </li>
          )}
        />
      ) : null}

      {matchingHidden.length > 0 ? (
        <CappedSection
          title="Hidden co-change"
          items={matchingHidden}
          renderItem={(h) => (
            <li key={`${h.file_a}:${h.file_b}`} className="atlas-finding">
              <div className="atlas-finding-top">
                <span className="atlas-pill" data-tone="warning">
                  {h.shared_commits} shared commits ({Math.round(h.coupling_score * 100)}%)
                </span>
                <CopyButton value={h.file_a} />
              </div>
              <span className="mono">
                {h.file_a} ↔ {h.file_b}
              </span>
            </li>
          )}
        />
      ) : null}
    </div>
  );
}

export function AtlasInspector({
  snapshot,
  findingsIndex,
  activeIssues,
  node,
  edge,
  nodeTitles,
  onFocusNode,
  onFrameNode,
  onClose,
}: AtlasInspectorProps) {
  if (!node && !edge) return null;
  const title = node ? node.title : `${edge?.label ?? "Problem link"}`;
  const badgeTone = node ? node.severity : (edge?.severity ?? "warning");
  const badgeLabel = node ? canonicalKindLabel(node.kind) : "Link";

  return (
    <FloatingPanel
      label="Atlas inspector"
      badge={
        <span className="atlas-pill" data-tone={badgeTone}>
          {badgeLabel}
        </span>
      }
      title={<span>{title}</span>}
      actions={
        node ? (
          <Button type="button" className="atlas-hud-btn" onClick={() => onFrameNode(node.id)}>
            Frame on map
          </Button>
        ) : undefined
      }
      onClose={onClose}
    >
      {node ? (
        <NodeDetails
          key={node.id}
          findingsIndex={findingsIndex}
          activeIssues={activeIssues}
          node={node}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
        />
      ) : edge ? (
        <EdgeDetails
          snapshot={snapshot}
          edge={edge}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
        />
      ) : null}
    </FloatingPanel>
  );
}
