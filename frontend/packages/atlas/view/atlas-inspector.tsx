import { Button } from "@ui-sdk/react/button";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { BlastResult } from "../scene/blast";
import type { AtlasGraphEdge, AtlasGraphNode } from "../scene/types";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly showHints: boolean;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onDrillUnit: (unit: string) => void;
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

function NodeDetails({
  snapshot,
  node,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  showHints,
  nodeTitles,
  onFocusNode,
  onDrillUnit,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly node: AtlasGraphNode;
  readonly blast: BlastResult | null;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly showHints: boolean;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onDrillUnit: (unit: string) => void;
}) {
  const file = node.filePath;
  const routeKey = node.routeKey;
  const mod = file ? snapshot.modules.find((m) => m.path === file) : undefined;
  const diags = file
    ? snapshot.diagnostics.filter((d) => d.file === file)
    : node.kind === "unit"
      ? snapshot.diagnostics.filter((d) =>
          snapshot.modules.some((m) => m.unit === node.id && m.path === d.file),
        )
      : [];
  const comp = file ? snapshot.complexity.filter((c) => c.file === file) : [];
  const dups = file
    ? snapshot.duplicates.filter((d) => d.file_a === file || d.file_b === file)
    : [];
  const dead = file ? snapshot.dead_symbols.filter((s) => s.file === file) : [];
  const allTypeDrift = routeKey
    ? snapshot.type_drift.filter((t) => `${t.method ?? "ANY"} ${t.path_norm}` === routeKey)
    : [];
  const typeDrift = showHints ? allTypeDrift : allTypeDrift.filter((t) => isRealTypeDrift(t.issue));
  const hiddenHints = allTypeDrift.length - typeDrift.length;
  const arch = file
    ? snapshot.arch_violations.filter((a) => a.src === file || a.dst === file)
    : node.kind === "unit"
      ? snapshot.arch_violations.filter((a) => {
          const srcUnit = snapshot.modules.find((m) => m.path === a.src)?.unit;
          const dstUnit = snapshot.modules.find((m) => m.path === a.dst)?.unit;
          return srcUnit === node.id || dstUnit === node.id;
        })
      : [];

  return (
    <div className="atlas-insp-body">
      <div className="atlas-insp-meta">
        <div>{node.subtitle}</div>
        {file ? <div className="mono">{file}</div> : null}
        {mod ? (
          <div>
            {mod.fan_in} callers · {mod.fan_out} dependencies · {mod.loc} lines
          </div>
        ) : null}
      </div>

      <div className="atlas-hud-group">
        {node.kind === "unit" ? (
          <Button type="button" onClick={() => onDrillUnit(node.id)}>
            Open files
          </Button>
        ) : null}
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
      ) : null}

      {hiddenHints > 0 ? (
        <div className="atlas-meta">
          {hiddenHints} optionality hints hidden. Toggle Show hints in the bar to view them.
        </div>
      ) : null}

      {typeDrift.length > 0 ? (
        <Section title="Contract mismatches" count={typeDrift.length}>
          <ul className="atlas-finding-list">
            {typeDrift.map((t) => (
              <li
                key={`${t.issue}:${t.field}:${t.b_file}:${t.b_line}:${t.f_file}:${t.f_line}`}
                className="atlas-finding"
              >
                <span
                  className="atlas-pill"
                  data-tone={isRealTypeDrift(t.issue) ? "danger" : "warning"}
                >
                  {issueLabel(t.issue)}
                </span>
                <span className="mono">
                  {t.field}: {t.b_file}:{t.b_line} / {t.f_file}:{t.f_line}
                </span>
                <span>{t.detail}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {arch.length > 0 ? (
        <Section title="Architecture violations" count={arch.length}>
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
        <Section title="Dead symbols" count={dead.length}>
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
    </div>
  );
}

export function AtlasInspector({
  snapshot,
  node,
  edge,
  blast,
  blastEnabled,
  onBlastEnabledChange,
  showHints,
  nodeTitles,
  onFocusNode,
  onDrillUnit,
  onClose,
}: AtlasInspectorProps) {
  if (!node && !edge) return null;
  const title = node ? node.title : `${edge?.label ?? "Edge"}`;
  const badgeTone = node ? node.severity : (edge?.severity ?? "ok");

  return (
    <FloatingPanel
      label="Atlas inspector"
      badge={
        <span className="atlas-pill" data-tone={badgeTone}>
          {node ? node.kind : "edge"}
        </span>
      }
      title={<span>{title}</span>}
      onClose={onClose}
    >
      {node ? (
        <NodeDetails
          snapshot={snapshot}
          node={node}
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={onBlastEnabledChange}
          showHints={showHints}
          nodeTitles={nodeTitles}
          onFocusNode={onFocusNode}
          onDrillUnit={onDrillUnit}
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
