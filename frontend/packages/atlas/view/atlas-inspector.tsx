import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useState } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { type AtlasSnippet, fetchAtlasSnippet } from "../api/client";
import {
  countBucketFindings,
  type FindingsBucket,
  type FindingsIndex,
  findingsForNode,
} from "../model/findings-index";
import { isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { BlastResult } from "../scene/blast";
import type { GraphRenderIndex } from "../scene/hit-index";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly index: GraphRenderIndex;
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onClose: () => void;
}

const DEFAULT_CAP = 12;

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

function NeighborList({
  title,
  ids,
  nodeTitles,
  onFocus,
}: {
  readonly title: string;
  readonly ids: ReadonlySet<string>;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocus: (id: string) => void;
}) {
  if (ids.size === 0) return null;
  return (
    <details className="atlas-insp-details">
      <summary>
        {title} ({ids.size})
      </summary>
      <div className="atlas-insp-details-body atlas-insp-list">
        {[...ids].map((id) => (
          <button key={id} type="button" className="atlas-insp-link" onClick={() => onFocus(id)}>
            {nodeTitles.get(id) ?? id}
          </button>
        ))}
      </div>
    </details>
  );
}

function CodePeekSection({
  filePath,
  line,
  endLine,
}: {
  readonly filePath: string;
  readonly line?: number;
  readonly endLine?: number;
}) {
  const start = line !== undefined ? Math.max(1, line) : 1;
  const end = endLine !== undefined ? Math.min(start + 79, Math.max(start, endLine)) : start + 39;
  const [state, setState] = useState<
    | { readonly kind: "loading" }
    | { readonly kind: "error"; readonly message: string }
    | { readonly kind: "ready"; readonly snippet: AtlasSnippet }
  >({ kind: "loading" });

  useEffect(() => {
    let active = true;
    setState({ kind: "loading" });
    fetchAtlasSnippet(filePath, start, end)
      .then((snippet) => {
        if (active) setState({ kind: "ready", snippet });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : "Failed to load code";
        setState({ kind: "error", message });
      });
    return () => {
      active = false;
    };
  }, [filePath, start, end]);

  return (
    <Section title={line !== undefined ? `Code peek (line ${start})` : "Code peek"}>
      {state.kind === "loading" ? (
        <div className="atlas-insp-meta">Loading source...</div>
      ) : state.kind === "error" ? (
        <div className="atlas-insp-meta">{state.message}</div>
      ) : (
        <pre className="atlas-code-peek">
          {state.snippet.lines
            .map((text, offset) => ({ lineNum: state.snippet.start_line + offset, text }))
            .map((row) => (
              <div key={row.lineNum} className="atlas-code-line">
                <span className="atlas-code-num">{row.lineNum}</span>
                <span>{row.text}</span>
              </div>
            ))}
        </pre>
      )}
    </Section>
  );
}

interface SectionEntry {
  readonly key: AtlasIssueKey;
  readonly node: React.ReactNode;
}

function buildFindingSections(options: {
  readonly bucket: FindingsBucket;
  readonly file: string | undefined;
  readonly isFolder: boolean;
  readonly onPeekLine: (line: number) => void;
  readonly onFocusNode: (id: string) => void;
}): SectionEntry[] {
  const { bucket, file, isFolder, onPeekLine, onFocusNode } = options;
  const sections: SectionEntry[] = [];

  if (bucket.typeDrift.length > 0) {
    sections.push({
      key: "type_drift",
      node: (
        <CappedSection
          key="type_drift"
          title="Contract mismatches"
          items={bucket.typeDrift}
          renderItem={(t) => {
            const localLine = t.b_file === file ? t.b_line : t.f_line;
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
                  {file ? (
                    <button
                      type="button"
                      className="atlas-clear-btn"
                      onClick={() => onPeekLine(localLine)}
                    >
                      Line {localLine}
                    </button>
                  ) : null}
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
                    Focus {otherFile}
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
              <button
                type="button"
                className="atlas-finding-btn mono"
                onClick={() => (file ? onPeekLine(b.line) : onFocusNode(b.file))}
              >
                {b.method ?? "ANY"} {b.path_norm} at {b.file}:{b.line}
              </button>
            </li>
          )}
        />
      ),
    });
  }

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
              <button
                type="button"
                className="atlas-finding-btn mono"
                onClick={() => (file ? onPeekLine(u.line) : onFocusNode(u.file))}
              >
                {u.method ?? "ANY"} {u.path_norm} at {u.file}:{u.line}
              </button>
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
          title="Architecture rules"
          items={bucket.archViolations}
          renderItem={(a) => {
            const other = a.src === file ? a.dst : a.src;
            return (
              <li key={`${a.rule}:${a.src}:${a.line}:${a.dst}`} className="atlas-finding">
                <div className="atlas-finding-top">
                  <span className="atlas-pill" data-tone="danger">
                    {issueLabel(a.rule)}
                  </span>
                  {a.src === file ? (
                    <button
                      type="button"
                      className="atlas-clear-btn"
                      onClick={() => onPeekLine(a.line)}
                    >
                      Line {a.line}
                    </button>
                  ) : null}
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
                    Focus {other}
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
          title="Import cycles"
          items={bucket.cycles}
          renderItem={(c) => (
            <li key={c.cycle} className="atlas-finding">
              <span className="atlas-pill" data-tone="danger">
                Cycle ({c.length})
              </span>
              <span className="mono">{c.cycle}</span>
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
          title="Hotspot files"
          items={bucket.hotspots}
          renderItem={(h) => (
            <li key={h.path} className="atlas-finding">
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => onFocusNode(h.path)}
              >
                {h.path} (priority {Math.round(h.score)})
              </button>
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
          title="Complexity"
          items={bucket.complexity}
          renderItem={(c) => (
            <li key={`${c.issue}:${c.file}:${c.line}:${c.name}`} className="atlas-finding">
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => (file ? onPeekLine(c.line) : onFocusNode(c.file))}
              >
                <span className="atlas-pill" data-tone="warning">
                  {issueLabel(c.issue)} ({c.value})
                </span>
                <span className="mono">
                  {c.name} at {c.file}:{c.line}
                </span>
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
          title="Duplicates"
          items={bucket.duplicates}
          renderItem={(d) => {
            const localStart = d.file_a === file ? d.start_a : d.start_b;
            const other = d.file_a === file ? d.file_b : d.file_a;
            return (
              <li key={d.clone_id} className="atlas-finding">
                <button
                  type="button"
                  className="atlas-finding-btn mono"
                  onClick={() => (file ? onPeekLine(localStart) : onFocusNode(d.file_a))}
                >
                  {d.file_a}:{d.start_a}-{d.end_a} ↔ {d.file_b}:{d.start_b}-{d.end_b} ({d.lines}{" "}
                  lines)
                </button>
                {other && other !== file ? (
                  <button
                    type="button"
                    className="atlas-clear-btn atlas-finding-focus"
                    onClick={() => onFocusNode(other)}
                  >
                    Focus {other}
                  </button>
                ) : null}
              </li>
            );
          }}
        />
      ),
    });
  }

  if (bucket.diagnostics.length > 0) {
    sections.push({
      key: "diagnostics",
      node: (
        <CappedSection
          key="diagnostics"
          title="Diagnostics"
          items={bucket.diagnostics}
          renderItem={(d) => (
            <li
              key={`${d.tool}:${d.code}:${d.file}:${d.line}:${d.message}`}
              className="atlas-finding"
            >
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => (file ? onPeekLine(d.line) : onFocusNode(d.file))}
              >
                <span className="atlas-pill" data-tone="warning">
                  {d.tool} {d.code}
                </span>
                <span className="mono">
                  {d.file}:{d.line}
                </span>
                <span>{d.message}</span>
              </button>
            </li>
          )}
        />
      ),
    });
  }

  if (bucket.deadSymbols.length > 0) {
    sections.push({
      key: "dead_symbols",
      node: (
        <CappedSection
          key="dead_symbols"
          title="Unused symbols"
          items={bucket.deadSymbols}
          renderItem={(s) => (
            <li key={`${s.symbol}:${s.file}:${s.line}`} className="atlas-finding">
              <button
                type="button"
                className="atlas-finding-btn mono"
                onClick={() => (file ? onPeekLine(s.line) : onFocusNode(s.file))}
              >
                {s.kind} {s.name} at {s.file}:{s.line}
              </button>
            </li>
          )}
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
          title="Config drift"
          items={bucket.configDrift}
          renderItem={(c) => (
            <li key={`${c.source}:${c.line}:${c.target}`} className="atlas-finding">
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => (file ? onPeekLine(c.line) : onFocusNode(c.source))}
              >
                <span className="atlas-pill" data-tone="warning">
                  {c.kind}
                </span>
                <span className="mono">
                  {c.source}:{c.line} → {c.target}
                </span>
              </button>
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
          title="Doc drift"
          items={bucket.docDrift}
          renderItem={(d) => (
            <li key={`${d.doc}:${d.line}:${d.target}`} className="atlas-finding">
              <button
                type="button"
                className="atlas-finding-btn"
                onClick={() => (file ? onPeekLine(d.line) : onFocusNode(d.doc))}
              >
                <span className="atlas-pill" data-tone="warning">
                  {d.kind}
                </span>
                <span className="mono">
                  {d.doc}:{d.line} → {d.target}
                </span>
              </button>
            </li>
          )}
        />
      ),
    });
  }

  return sections;
}

function NodeDetails({
  index,
  findingsIndex,
  activeIssues,
  node,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  nodeTitles,
  onFocusNode,
}: {
  readonly index: GraphRenderIndex;
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly node: AtlasGraphNode;
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
}) {
  const file = node.filePath;
  const isFolder = node.kind === "folder";
  const isSymbol = node.kind === "class" || node.kind === "function" || node.kind === "variable";
  const mod = file ? findingsIndex.moduleByFile.get(file) : undefined;
  const spot = file ? findingsIndex.byFile.get(file)?.hotspots[0] : undefined;
  const [peekLine, setPeekLine] = useState<number | null>(null);

  const { primary, otherFile } = useMemo(
    () => findingsForNode(findingsIndex, node),
    [findingsIndex, node],
  );

  const { callers, callees } = useMemo(() => {
    const members = index.memberSetByHullId.get(node.id) ?? new Set([node.id]);
    const incident =
      index.edgesByContainerId.get(node.id) ?? index.edgesByNodeId.get(node.id) ?? [];
    const inSet = new Set<string>();
    const outSet = new Set<string>();
    for (const edge of incident) {
      const fromIn = members.has(edge.from);
      const toIn = members.has(edge.to);
      if (toIn && !fromIn) inSet.add(edge.from);
      if (fromIn && !toIn) outSet.add(edge.to);
    }
    return { callers: inSet, callees: outSet };
  }, [index, node.id]);

  const primarySections = buildFindingSections({
    bucket: primary,
    file,
    isFolder,
    onPeekLine: setPeekLine,
    onFocusNode,
  });
  const pinnedSections = primarySections.filter((s) => activeIssues.has(s.key));
  const restSections = primarySections.filter((s) => !activeIssues.has(s.key));
  const otherSections = otherFile
    ? buildFindingSections({
        bucket: otherFile,
        file,
        isFolder: false,
        onPeekLine: setPeekLine,
        onFocusNode,
      })
    : [];

  const peekStart = peekLine ?? node.line;
  const peekEnd = peekLine !== null ? peekLine + 39 : node.endLine;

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
              God module
            </span>
          ) : null}
        </div>
        {file ? (
          <div className="mono">
            {file}
            {isSymbol && node.line !== undefined
              ? `:${node.line}-${node.endLine ?? node.line}`
              : ""}
          </div>
        ) : null}
        {mod && !isSymbol ? (
          <div>
            {mod.fan_in} callers · {mod.fan_out} dependencies · {mod.loc} lines
          </div>
        ) : null}
        {spot && !isSymbol ? (
          <div>
            Hotspot priority {Math.round(spot.score)} · {spot.commits} commits
          </div>
        ) : null}
      </div>

      <div className="atlas-hud-group">
        <Button
          type="button"
          aria-pressed={blastEnabled}
          data-active={blastEnabled ? "" : undefined}
          onClick={() => onBlastEnabledChange(!blastEnabled)}
        >
          Highlight impact
        </Button>
      </div>

      {blast ? (
        <>
          <NeighborList
            title="Called by"
            ids={blast.upstream}
            nodeTitles={nodeTitles}
            onFocus={onFocusNode}
          />
          <NeighborList
            title="Uses"
            ids={blast.downstream}
            nodeTitles={nodeTitles}
            onFocus={onFocusNode}
          />
        </>
      ) : (
        <>
          <NeighborList
            title="Callers"
            ids={callers}
            nodeTitles={nodeTitles}
            onFocus={onFocusNode}
          />
          <NeighborList
            title="Callees"
            ids={callees}
            nodeTitles={nodeTitles}
            onFocus={onFocusNode}
          />
        </>
      )}

      {pinnedSections.map((s) => s.node)}

      {file ? (
        <CodePeekSection
          filePath={file}
          {...(peekStart !== undefined ? { line: peekStart } : {})}
          {...(peekEnd !== undefined ? { endLine: peekEnd } : {})}
        />
      ) : null}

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
  index,
  edge,
  nodeTitles,
  onFocusNode,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly index: GraphRenderIndex;
  readonly edge: AtlasGraphEdge;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
}) {
  const fromFile = index.nodeById.get(edge.from)?.filePath ?? edge.from;
  const toFile = index.nodeById.get(edge.to)?.filePath ?? edge.to;

  const matchingTypeDrift = snapshot.type_drift.filter(
    (t) =>
      (t.f_file === fromFile && t.b_file === toFile) ||
      (t.b_file === fromFile && t.f_file === toFile),
  );
  const matchingArch = snapshot.arch_violations.filter(
    (a) => a.src === fromFile && a.dst === toFile,
  );
  const matchingDups = snapshot.duplicates.filter(
    (d) =>
      (d.file_a === fromFile && d.file_b === toFile) ||
      (d.file_b === fromFile && d.file_a === toFile),
  );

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
          title="Contract mismatches"
          items={matchingTypeDrift}
          renderItem={(t) => (
            <li
              key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_line}:${t.f_line}`}
              className="atlas-finding"
            >
              <span
                className="atlas-pill"
                data-tone={isRealTypeDrift(t.issue) ? "danger" : "warning"}
              >
                {issueLabel(t.issue)}
              </span>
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
          title="Architecture rules"
          items={matchingArch}
          renderItem={(a) => (
            <li key={`${a.rule}:${a.src}:${a.line}:${a.dst}`} className="atlas-finding">
              <span className="atlas-pill" data-tone="danger">
                {issueLabel(a.rule)}
              </span>
              <span>{a.detail}</span>
            </li>
          )}
        />
      ) : null}

      {matchingDups.length > 0 ? (
        <CappedSection
          title="Duplicates"
          items={matchingDups}
          renderItem={(d) => (
            <li key={d.clone_id} className="atlas-finding">
              <span className="mono">
                {d.file_a}:{d.start_a}-{d.end_a} ↔ {d.file_b}:{d.start_b}-{d.end_b} ({d.lines}{" "}
                lines)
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
  index,
  findingsIndex,
  activeIssues,
  node,
  edge,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  nodeTitles,
  onFocusNode,
  onClose,
}: AtlasInspectorProps) {
  if (!node && !edge) return null;
  const title = node ? node.title : `${edge?.label ?? "Edge"}`;
  const badgeTone = node ? node.severity : (edge?.severity ?? "ok");
  const badgeLabel = node ? (node.subtype ?? node.kind) : (edge?.kind ?? "import");

  return (
    <FloatingPanel
      label="Atlas inspector"
      badge={
        <span className="atlas-pill" data-tone={badgeTone}>
          {badgeLabel}
        </span>
      }
      title={<span>{title}</span>}
      onClose={onClose}
    >
      {node ? (
        <NodeDetails
          key={node.id}
          index={index}
          findingsIndex={findingsIndex}
          activeIssues={activeIssues}
          node={node}
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={onBlastEnabledChange}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
        />
      ) : edge ? (
        <EdgeDetails
          snapshot={snapshot}
          index={index}
          edge={edge}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
        />
      ) : null}
    </FloatingPanel>
  );
}
