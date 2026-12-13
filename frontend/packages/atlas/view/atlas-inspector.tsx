import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useState } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { type AtlasSnippet, fetchAtlasSnippet } from "../api/client";
import { isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { BlastResult } from "../scene/blast";
import type {
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasLocalOverrides,
  AtlasNodeKind,
} from "../scene/types";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childCounts: Readonly<Record<AtlasNodeKind, number>> | undefined;
  readonly onToggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly onClearLocalOverrides: (nodeId?: string) => void;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onClose: () => void;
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
    <Section title={title} count={ids.size}>
      <div className="atlas-insp-list">
        {[...ids].map((id) => (
          <button key={id} type="button" className="atlas-insp-link" onClick={() => onFocus(id)}>
            {nodeTitles.get(id) ?? id}
          </button>
        ))}
      </div>
    </Section>
  );
}

const LOCAL_KINDS: readonly { readonly kind: AtlasNodeKind; readonly label: string }[] = [
  { kind: "file", label: "Files" },
  { kind: "class", label: "Classes" },
  { kind: "function", label: "Functions" },
  { kind: "variable", label: "Variables" },
];

function LocalKindToggles({
  node,
  visibleKinds,
  localOverrides,
  childCounts,
  onToggleLocalKind,
  onClearLocalOverrides,
}: {
  readonly node: AtlasGraphNode;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childCounts: Readonly<Record<AtlasNodeKind, number>> | undefined;
  readonly onToggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly onClearLocalOverrides: (nodeId?: string) => void;
}) {
  if ((node.kind !== "folder" && node.kind !== "file") || !childCounts) return null;
  const items = LOCAL_KINDS.filter(
    (item) => !(node.kind === "file" && item.kind === "file") && childCounts[item.kind] > 0,
  );
  if (items.length === 0) return null;
  const hasOverride = localOverrides.has(node.id);
  return (
    <Section title="Show inside">
      <div className="atlas-local-toggles">
        {items.map((item) => {
          const active = localOverrides.get(node.id)?.[item.kind] ?? visibleKinds.has(item.kind);
          return (
            <button
              key={item.kind}
              type="button"
              className="atlas-local-btn"
              aria-pressed={active}
              data-active={active ? "" : undefined}
              onClick={() => onToggleLocalKind(node.id, item.kind, visibleKinds.has(item.kind))}
            >
              <span>{item.label}</span>
              <span className="atlas-badge-count">{childCounts[item.kind]}</span>
            </button>
          );
        })}
        {hasOverride ? (
          <button
            type="button"
            className="atlas-clear-btn"
            onClick={() => onClearLocalOverrides(node.id)}
          >
            Reset
          </button>
        ) : null}
      </div>
    </Section>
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
    <Section title="Code peek">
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

function NodeDetails({
  snapshot,
  node,
  depEdges,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  visibleKinds,
  localOverrides,
  childCounts,
  onToggleLocalKind,
  onClearLocalOverrides,
  nodeTitles,
  onFocusNode,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly node: AtlasGraphNode;
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childCounts: Readonly<Record<AtlasNodeKind, number>> | undefined;
  readonly onToggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly onClearLocalOverrides: (nodeId?: string) => void;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
}) {
  const file = node.filePath;
  const isFolder = node.kind === "folder";
  const isSymbol = node.kind === "class" || node.kind === "function" || node.kind === "variable";
  const unitFiles =
    isFolder && node.unit
      ? new Set(snapshot.modules.filter((m) => m.unit === node.unit).map((m) => m.path))
      : null;
  const matchesFile = (path: string) => (file ? path === file : (unitFiles?.has(path) ?? false));

  const mod = file ? snapshot.modules.find((m) => m.path === file) : undefined;
  const spot = file ? snapshot.hotspots.find((h) => h.path === file) : undefined;
  const unitHotspots =
    isFolder && node.unit ? snapshot.hotspots.filter((h) => h.unit === node.unit) : [];

  const typeDrift = snapshot.type_drift.filter(
    (t) => matchesFile(t.b_file) || matchesFile(t.f_file),
  );

  const unused = snapshot.api_drift.filter(
    (d) => d.issue === "orphan_endpoint" && matchesFile(d.file),
  );
  const arch = snapshot.arch_violations.filter((a) => matchesFile(a.src) || matchesFile(a.dst));
  const comp = snapshot.complexity.filter((c) => matchesFile(c.file));
  const dups = snapshot.duplicates.filter((d) => matchesFile(d.file_a) || matchesFile(d.file_b));
  const diags = snapshot.diagnostics.filter((d) => matchesFile(d.file));
  const dead = file ? snapshot.dead_symbols.filter((s) => s.file === file) : [];
  const configDrift = snapshot.config_drift.filter((c) => matchesFile(c.source));
  const docDrift = file ? snapshot.doc_drift.filter((d) => d.doc === file) : [];

  const callers = useMemo(
    () => new Set(depEdges.filter((e) => e.to === node.id).map((e) => e.from)),
    [depEdges, node.id],
  );
  const callees = useMemo(
    () => new Set(depEdges.filter((e) => e.from === node.id).map((e) => e.to)),
    [depEdges, node.id],
  );

  return (
    <div className="atlas-insp-body">
      <div className="atlas-insp-meta">
        <div>{node.subtitle}</div>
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

      {!isSymbol ? (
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
      ) : null}

      <LocalKindToggles
        node={node}
        visibleKinds={visibleKinds}
        localOverrides={localOverrides}
        childCounts={childCounts}
        onToggleLocalKind={onToggleLocalKind}
        onClearLocalOverrides={onClearLocalOverrides}
      />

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

      {file ? (
        <CodePeekSection
          filePath={file}
          {...(node.line !== undefined ? { line: node.line } : {})}
          {...(node.endLine !== undefined ? { endLine: node.endLine } : {})}
        />
      ) : null}

      {typeDrift.length > 0 ? (
        <Section title="Contract mismatches" count={typeDrift.length}>
          <ul className="atlas-finding-list">
            {typeDrift.slice(0, 20).map((t) => (
              <li
                key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_file}:${t.b_line}:${t.f_file}:${t.f_line}`}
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
                <span className="mono">
                  {t.b_file}:{t.b_line} / {t.f_file}:{t.f_line}
                </span>
                <span>{t.detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {unused.length > 0 ? (
        <Section title="Unused endpoints" count={unused.length}>
          <ul className="atlas-finding-list">
            {unused.map((u) => (
              <li key={`${u.method}:${u.path_norm}:${u.line}`} className="atlas-finding">
                <span className="mono">
                  {u.method ?? "ANY"} {u.path_norm} at {u.file}:{u.line}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {arch.length > 0 ? (
        <Section title="Architecture rules" count={arch.length}>
          <ul className="atlas-finding-list">
            {arch.map((a) => (
              <li key={`${a.rule}:${a.src}:${a.line}:${a.dst}`} className="atlas-finding">
                <span className="atlas-pill" data-tone="danger">
                  {issueLabel(a.rule)}
                </span>
                <span className="mono">
                  {a.src}:{a.line} → {a.dst}
                </span>
                <span>{a.detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {unitHotspots.length > 0 ? (
        <Section title="Hotspot files" count={unitHotspots.length}>
          <div className="atlas-insp-list">
            {unitHotspots.slice(0, 10).map((h) => (
              <button
                key={h.path}
                type="button"
                className="atlas-insp-link"
                onClick={() => onFocusNode(h.path)}
              >
                {h.path} (priority {Math.round(h.score)})
              </button>
            ))}
          </div>
        </Section>
      ) : null}

      {comp.length > 0 ? (
        <Section title="Complexity" count={comp.length}>
          <ul className="atlas-finding-list">
            {comp.map((c) => (
              <li key={`${c.issue}:${c.file}:${c.line}:${c.name}`} className="atlas-finding">
                <span className="atlas-pill" data-tone="warning">
                  {issueLabel(c.issue)} ({c.value})
                </span>
                <span className="mono">
                  {c.name} at {c.file}:{c.line}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {dups.length > 0 ? (
        <Section title="Duplicates" count={dups.length}>
          <ul className="atlas-finding-list">
            {dups.map((d) => (
              <li key={d.clone_id} className="atlas-finding">
                <span className="mono">
                  {d.file_a}:{d.start_a}-{d.end_a} ↔ {d.file_b}:{d.start_b}-{d.end_b} ({d.lines}{" "}
                  lines)
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {diags.length > 0 ? (
        <Section title="Diagnostics" count={diags.length}>
          <ul className="atlas-finding-list">
            {diags.slice(0, 20).map((d) => (
              <li
                key={`${d.tool}:${d.code}:${d.file}:${d.line}:${d.message}`}
                className="atlas-finding"
              >
                <span className="atlas-pill" data-tone="warning">
                  {d.tool} {d.code}
                </span>
                <span className="mono">
                  {d.file}:{d.line}
                </span>
                <span>{d.message}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {dead.length > 0 ? (
        <Section title="Unused symbols" count={dead.length}>
          <ul className="atlas-finding-list">
            {dead.slice(0, 20).map((s) => (
              <li key={`${s.symbol}:${s.file}:${s.line}`} className="atlas-finding">
                <span className="mono">
                  {s.kind} {s.name} at {s.file}:{s.line}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {configDrift.length > 0 ? (
        <Section title="Config drift" count={configDrift.length}>
          <ul className="atlas-finding-list">
            {configDrift.map((c) => (
              <li key={`${c.source}:${c.line}:${c.target}`} className="atlas-finding">
                <span className="atlas-pill" data-tone="warning">
                  {c.kind}
                </span>
                <span className="mono">
                  {c.source}:{c.line} → {c.target}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {docDrift.length > 0 ? (
        <Section title="Doc drift" count={docDrift.length}>
          <ul className="atlas-finding-list">
            {docDrift.slice(0, 20).map((d) => (
              <li key={`${d.doc}:${d.line}:${d.target}`} className="atlas-finding">
                <span className="atlas-pill" data-tone="warning">
                  {d.kind}
                </span>
                <span className="mono">
                  {d.doc}:{d.line} → {d.target}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

export function AtlasInspector({
  snapshot,
  node,
  edge,
  depEdges,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  visibleKinds,
  localOverrides,
  childCounts,
  onToggleLocalKind,
  onClearLocalOverrides,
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
          snapshot={snapshot}
          node={node}
          depEdges={depEdges}
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={onBlastEnabledChange}
          visibleKinds={visibleKinds}
          localOverrides={localOverrides}
          childCounts={childCounts}
          onToggleLocalKind={onToggleLocalKind}
          onClearLocalOverrides={onClearLocalOverrides}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
        />
      ) : edge ? (
        <div className="atlas-insp-body">
          <div className="atlas-insp-meta">
            <div className="mono">{edge.from}</div>
            <div>→</div>
            <div className="mono">{edge.to}</div>
            <div>{edge.detail}</div>
          </div>
        </div>
      ) : null}
    </FloatingPanel>
  );
}
