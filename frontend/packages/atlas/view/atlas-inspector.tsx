import { Button } from "@ui-sdk/react/button";
import { useMemo } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { formatIssueForAgent, healthVerdict, plainEdgeLabel } from "../model/business-copy";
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
import type { IssueStory } from "../model/tour";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { CappedSection, IssueCard, IssueVisualBlock } from "./atlas-inspector-cards";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly activeStory?: IssueStory | null | undefined;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onFrameNode: (id: string) => void;
  readonly onClose: () => void;
}

interface SectionEntry {
  readonly key: AtlasIssueKey;
  readonly node: React.ReactNode;
}

function shortName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function buildErrorSections(options: {
  readonly bucket: FindingsBucket;
  readonly file: string | undefined;
  readonly onFocusNode: (id: string) => void;
}): SectionEntry[] {
  const { bucket, file, onFocusNode } = options;
  const sections: SectionEntry[] = [];

  if (bucket.typeDrift.length > 0) {
    const sortedTypeDrift = [...bucket.typeDrift].sort(
      (a, b) => Number(isRealTypeDrift(b.issue)) - Number(isRealTypeDrift(a.issue)),
    );
    sections.push({
      key: "type_drift",
      node: (
        <CappedSection
          key="type_drift"
          title="API data mismatch"
          items={sortedTypeDrift}
          renderItem={(t) => {
            const otherFile = t.b_file === file ? t.f_file : t.b_file;
            const tone = isRealTypeDrift(t.issue) ? "danger" : "warning";
            return (
              <IssueCard
                key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_file}:${t.b_line}:${t.f_file}:${t.f_line}`}
                issueKey="type_drift"
                tone={tone}
                pillLabel={issueLabel(t.issue)}
                visual={{
                  kind: "mismatch",
                  leftLabel: shortName(t.f_file),
                  leftValue: t.field,
                  rightLabel: shortName(t.b_file),
                  rightValue: t.detail || issueLabel(t.issue),
                }}
                agentText={formatIssueForAgent({
                  issueKey: "type_drift",
                  title: issueLabel(t.issue),
                  severity: tone === "danger" ? "Error" : "Warning",
                  locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
                  detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
                })}
                jumpTo={otherFile && otherFile !== file ? otherFile : undefined}
                onFocusNode={onFocusNode}
              />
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
            <IssueCard
              key={`${b.method}:${b.path_norm}:${b.file}:${b.line}`}
              issueKey="broken_call"
              tone="danger"
              pillLabel="Broken API call"
              visual={{
                kind: "broken_link",
                left: shortName(b.file),
                right: `${b.method ?? "ANY"} ${b.path_norm}`,
              }}
              agentText={formatIssueForAgent({
                issueKey: "broken_call",
                severity: "Error",
                locations: [`${b.file}:${b.line}`],
                detail: `${b.method ?? "ANY"} ${b.path_norm}`,
              })}
            />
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
              <IssueCard
                key={`${a.rule}:${a.src}:${a.line}:${a.dst}`}
                issueKey="arch_violations"
                tone="danger"
                pillLabel={issueLabel(a.rule)}
                visual={{
                  kind: "broken_link",
                  left: shortName(a.src),
                  right: shortName(a.dst),
                  tag: issueLabel(a.rule),
                }}
                agentText={formatIssueForAgent({
                  issueKey: "arch_violations",
                  title: issueLabel(a.rule),
                  severity: "Error",
                  locations: [`${a.src}:${a.line}`, a.dst],
                  detail: a.detail,
                })}
                jumpTo={other && other !== file ? other : undefined}
                onFocusNode={onFocusNode}
              />
            );
          }}
        />
      ),
    });
  }

  if (bucket.cycles.length > 0) {
    const sortedCycles = [...bucket.cycles].sort((a, b) => b.length - a.length);
    sections.push({
      key: "cycles",
      node: (
        <CappedSection
          key="cycles"
          title="Dependency cycles"
          items={sortedCycles}
          renderItem={(c) => (
            <IssueCard
              key={c.cycle}
              issueKey="cycles"
              tone="danger"
              pillLabel={`Dependency cycle (${c.length})`}
              visual={{
                kind: "loop",
                steps: c.cycle
                  .split(/\s*(?:->|→|,)\s*/)
                  .map((p) => shortName(p.trim()))
                  .filter(Boolean),
              }}
              agentText={formatIssueForAgent({
                issueKey: "cycles",
                severity: "Error",
                locations: file ? [file] : [],
                detail: c.cycle,
              })}
            />
          )}
        />
      ),
    });
  }

  if (bucket.complexity.length > 0) {
    const sortedComplexity = [...bucket.complexity].sort((a, b) => b.value - a.value);
    sections.push({
      key: "complexity",
      node: (
        <CappedSection
          key="complexity"
          title="High complexity"
          items={sortedComplexity}
          renderItem={(c) => (
            <IssueCard
              key={`${c.issue}:${c.file}:${c.line}:${c.name}`}
              issueKey="complexity"
              tone="danger"
              pillLabel={`${issueLabel(c.issue)} (${c.value})`}
              visual={{
                kind: "stats",
                stats: [
                  { label: "Item", value: c.name },
                  { label: issueLabel(c.issue), value: `${c.value}`, risky: true },
                ],
              }}
              agentText={formatIssueForAgent({
                issueKey: "complexity",
                title: issueLabel(c.issue),
                severity: "Error",
                locations: [`${c.file}:${c.line}`],
                detail: `${c.name} (${c.value})`,
              })}
            />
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
            <IssueCard
              key={`${u.method}:${u.path_norm}:${u.file}:${u.line}`}
              issueKey="orphan_endpoint"
              tone="warning"
              pillLabel="Unused endpoint"
              visual={{
                kind: "status",
                item: `${u.method ?? "ANY"} ${u.path_norm}`,
                badge: "0 callers",
                tone: "warning",
              }}
              agentText={formatIssueForAgent({
                issueKey: "orphan_endpoint",
                severity: "Warning",
                locations: [`${u.file}:${u.line}`],
                detail: `${u.method ?? "ANY"} ${u.path_norm}`,
              })}
            />
          )}
        />
      ),
    });
  }

  if (isFolder && bucket.hotspots.length > 0) {
    const sortedHotspots = [...bucket.hotspots].sort((a, b) => b.score - a.score);
    sections.push({
      key: "hotspots",
      node: (
        <CappedSection
          key="hotspots"
          title="Hotspots"
          items={sortedHotspots}
          renderItem={(h) => (
            <IssueCard
              key={h.path}
              issueKey="hotspots"
              tone="warning"
              pillLabel={`Hotspot (${h.commits} commits)`}
              visual={{
                kind: "stats",
                stats: [
                  { label: "Edits", value: `${h.commits}`, risky: true },
                  { label: "Links", value: `${h.fan_in + h.fan_out}` },
                  { label: "Tests", value: `${h.cov_hits}`, risky: h.cov_hits === 0 },
                ],
              }}
              agentText={formatIssueForAgent({
                issueKey: "hotspots",
                severity: "Warning",
                locations: [h.path],
                detail: `${h.commits} commits, ${h.cov_hits} coverage hits`,
              })}
              jumpTo={h.path}
              onFocusNode={onFocusNode}
            />
          )}
        />
      ),
    });
  }

  if (bucket.duplicates.length > 0) {
    const sortedDuplicates = [...bucket.duplicates].sort((a, b) => b.lines - a.lines);
    sections.push({
      key: "duplicates",
      node: (
        <CappedSection
          key="duplicates"
          title="Duplicate code"
          items={sortedDuplicates}
          renderItem={(d) => {
            const other = d.file_a === file ? d.file_b : d.file_a;
            return (
              <IssueCard
                key={d.clone_id}
                issueKey="duplicates"
                tone="warning"
                pillLabel={`Duplicate (${d.lines} lines)`}
                visual={{
                  kind: "pair",
                  left: shortName(d.file_a),
                  right: shortName(d.file_b),
                  badge: `${d.lines} lines`,
                  symbol: "≡",
                }}
                agentText={formatIssueForAgent({
                  issueKey: "duplicates",
                  severity: "Warning",
                  locations: [
                    `${d.file_a}:${d.start_a}-${d.end_a}`,
                    `${d.file_b}:${d.start_b}-${d.end_b}`,
                  ],
                  detail: `${d.lines} duplicated lines`,
                })}
                jumpTo={other && other !== file ? other : undefined}
                onFocusNode={onFocusNode}
              />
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
            <IssueCard
              key={`${item.testOnly ? "test" : "dead"}:${item.symbol}:${item.file}:${item.line}`}
              issueKey="unused_code"
              tone="warning"
              pillLabel={item.testOnly ? "Tests only" : "Unused code"}
              visual={{
                kind: "status",
                item: item.name,
                badge: item.testOnly ? "Tests only" : "0 callers",
                tone: "warning",
              }}
              agentText={formatIssueForAgent({
                issueKey: "unused_code",
                title: item.testOnly ? "Unused code (tests only)" : "Unused code",
                severity: "Warning",
                locations: [`${item.file}:${item.line}`],
                detail: `${item.kind} ${item.name}`,
              })}
            />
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
          renderItem={(e) => {
            const isSecret = e.issue === "public_secret";
            return (
              <IssueCard
                key={`${e.issue}:${e.name}:${e.file}:${e.line}`}
                issueKey={isSecret ? "public_secret" : "env_drift"}
                tone={isSecret ? "danger" : "warning"}
                pillLabel={issueLabel(e.issue)}
                visual={
                  isSecret
                    ? { kind: "secret", keyName: e.name, target: "Browser (Public)" }
                    : { kind: "status", item: e.name, badge: issueLabel(e.issue), tone: "warning" }
                }
                agentText={formatIssueForAgent({
                  issueKey: isSecret ? "public_secret" : "env_drift",
                  title: issueLabel(e.issue),
                  severity: isSecret ? "Error" : "Warning",
                  locations: [`${e.file}:${e.line}`],
                  detail: e.name,
                })}
              />
            );
          }}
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
            <IssueCard
              key={`${u.file}:${u.line}:${u.name}`}
              issueKey="untested"
              tone="warning"
              pillLabel="Untested code"
              visual={{
                kind: "stats",
                stats: [
                  { label: "Target", value: u.name },
                  { label: "Tests", value: "0", risky: true },
                ],
              }}
              agentText={formatIssueForAgent({
                issueKey: "untested",
                severity: "Warning",
                locations: [`${u.file}:${u.line}`],
                detail: `${u.kind} ${u.name}`,
              })}
            />
          )}
        />
      ),
    });
  }

  if (bucket.hiddenCoupling.length > 0) {
    const sortedHidden = [...bucket.hiddenCoupling].sort(
      (a, b) => b.coupling_score - a.coupling_score,
    );
    sections.push({
      key: "hidden_coupling",
      node: (
        <CappedSection
          key="hidden_coupling"
          title="Hidden co-change"
          items={sortedHidden}
          renderItem={(h) => {
            const other = h.file_a === file ? h.file_b : h.file_a;
            const pct = Math.round(h.coupling_score * 100);
            return (
              <IssueCard
                key={`${h.file_a}:${h.file_b}`}
                issueKey="hidden_coupling"
                tone="warning"
                pillLabel={`${pct}% edited together`}
                visual={{
                  kind: "pair",
                  left: shortName(h.file_a),
                  right: shortName(h.file_b),
                  badge: `${pct}% edited together`,
                  symbol: "⇄",
                }}
                agentText={formatIssueForAgent({
                  issueKey: "hidden_coupling",
                  severity: "Warning",
                  locations: [h.file_a, h.file_b],
                  detail: `${h.shared_commits} shared commits (${pct}%)`,
                })}
                jumpTo={other && other !== file ? other : undefined}
                onFocusNode={onFocusNode}
              />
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
            <IssueCard
              key={`${c.source}:${c.line}:${c.target}`}
              issueKey="config_drift"
              tone="warning"
              pillLabel={c.kind}
              visual={{
                kind: "broken_link",
                left: shortName(c.source),
                right: c.target,
                tag: c.kind,
              }}
              agentText={formatIssueForAgent({
                issueKey: "config_drift",
                severity: "Warning",
                locations: [`${c.source}:${c.line}`],
                detail: `${c.kind} -> ${c.target}`,
              })}
            />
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
            <IssueCard
              key={`${d.doc}:${d.line}:${d.target}`}
              issueKey="doc_drift"
              tone="warning"
              pillLabel={d.kind}
              visual={{
                kind: "broken_link",
                left: shortName(d.doc),
                right: d.target,
                tag: d.kind,
              }}
              agentText={formatIssueForAgent({
                issueKey: "doc_drift",
                severity: "Warning",
                locations: [`${d.doc}:${d.line}`],
                detail: `${d.kind} -> ${d.target}`,
              })}
            />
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
  const mod = file ? findingsIndex.moduleByFile.get(file) : undefined;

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

  const errorCount =
    primary.typeDrift.filter((t) => isRealTypeDrift(t.issue)).length +
    primary.brokenCalls.length +
    primary.archViolations.length +
    primary.cycles.length +
    primary.complexity.length +
    (mod?.god ? 1 : 0);
  const warningCount = Math.max(0, countBucketFindings(primary) - errorCount);
  const verdict = healthVerdict(errorCount, warningCount);

  return (
    <div className="atlas-insp-body">
      <div className="atlas-finding-top">
        <span className="atlas-pill" data-tone={verdict.tone}>
          {verdict.label}
        </span>
        {node.parentId ? (
          <button
            type="button"
            className="atlas-clear-btn"
            onClick={() => {
              if (node.parentId) onFocusNode(node.parentId);
            }}
          >
            ↑ {nodeTitles.get(node.parentId) ?? node.parentId}
          </button>
        ) : null}
      </div>

      {mod?.god ? (
        <IssueCard
          issueKey="god_modules"
          tone="danger"
          pillLabel="Oversized file"
          visual={{
            kind: "stats",
            stats: [
              { label: "Size", value: `${mod.loc}`, risky: true },
              { label: "Inbound", value: `${mod.fan_in}`, risky: mod.fan_in > 8 },
              { label: "Outbound", value: `${mod.fan_out}`, risky: mod.fan_out > 8 },
            ],
          }}
          agentText={formatIssueForAgent({
            issueKey: "god_modules",
            severity: "Error",
            locations: [mod.path],
            detail: `Oversized file (${mod.loc} lines)`,
          })}
        />
      ) : null}

      {pinnedSections.map((s) => s.node)}
      {restSections.map((s) => s.node)}

      {allSections.length === 0 && !mod?.god ? (
        <p className="atlas-meta">No issues in this area.</p>
      ) : null}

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

  const fromTitle = nodeTitles.get(edge.from) ?? edge.from;
  const toTitle = nodeTitles.get(edge.to) ?? edge.to;

  return (
    <div className="atlas-insp-body">
      <div className="atlas-role-row">
        <button type="button" className="atlas-insp-link" onClick={() => onFocusNode(edge.from)}>
          {fromTitle}
        </button>
        <button type="button" className="atlas-insp-link" onClick={() => onFocusNode(edge.to)}>
          {toTitle}
        </button>
      </div>

      {matchingTypeDrift.length > 0 ? (
        <CappedSection
          title="API data mismatches"
          items={matchingTypeDrift}
          renderItem={(t) => {
            const tone = isRealTypeDrift(t.issue) ? "danger" : "warning";
            return (
              <IssueCard
                key={`${t.issue}:${t.method ?? "ANY"}:${t.path_norm}:${t.field}:${t.b_line}:${t.f_line}`}
                issueKey="type_drift"
                tone={tone}
                pillLabel={issueLabel(t.issue)}
                visual={{
                  kind: "mismatch",
                  leftLabel: shortName(t.f_file),
                  leftValue: t.field,
                  rightLabel: shortName(t.b_file),
                  rightValue: t.detail || issueLabel(t.issue),
                }}
                agentText={formatIssueForAgent({
                  issueKey: "type_drift",
                  title: issueLabel(t.issue),
                  severity: tone === "danger" ? "Error" : "Warning",
                  locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
                  detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
                })}
              />
            );
          }}
        />
      ) : null}

      {matchingArch.length > 0 ? (
        <CappedSection
          title="Architecture violations"
          items={matchingArch}
          renderItem={(a) => (
            <IssueCard
              key={`${a.rule}:${a.src}:${a.line}:${a.dst}`}
              issueKey="arch_violations"
              tone="danger"
              pillLabel={issueLabel(a.rule)}
              visual={{
                kind: "broken_link",
                left: shortName(a.src),
                right: shortName(a.dst),
                tag: issueLabel(a.rule),
              }}
              agentText={formatIssueForAgent({
                issueKey: "arch_violations",
                title: issueLabel(a.rule),
                severity: "Error",
                locations: [`${a.src}:${a.line}`, a.dst],
                detail: a.detail,
              })}
            />
          )}
        />
      ) : null}

      {matchingCycles.length > 0 ? (
        <CappedSection
          title="Dependency cycles"
          items={matchingCycles}
          renderItem={(c) => (
            <IssueCard
              key={c.cycle}
              issueKey="cycles"
              tone="danger"
              pillLabel={`Dependency cycle (${c.length})`}
              visual={{
                kind: "loop",
                steps: c.cycle
                  .split(/\s*(?:->|→|,)\s*/)
                  .map((p) => shortName(p.trim()))
                  .filter(Boolean),
              }}
              agentText={formatIssueForAgent({
                issueKey: "cycles",
                severity: "Error",
                locations: [fromFile, toFile],
                detail: c.cycle,
              })}
            />
          )}
        />
      ) : null}

      {matchingDups.length > 0 ? (
        <CappedSection
          title="Duplicate code"
          items={matchingDups}
          renderItem={(d) => (
            <IssueCard
              key={d.clone_id}
              issueKey="duplicates"
              tone="warning"
              pillLabel={`Duplicate (${d.lines} lines)`}
              visual={{
                kind: "pair",
                left: shortName(d.file_a),
                right: shortName(d.file_b),
                badge: `${d.lines} lines`,
                symbol: "≡",
              }}
              agentText={formatIssueForAgent({
                issueKey: "duplicates",
                severity: "Warning",
                locations: [
                  `${d.file_a}:${d.start_a}-${d.end_a}`,
                  `${d.file_b}:${d.start_b}-${d.end_b}`,
                ],
                detail: `${d.lines} duplicated lines`,
              })}
            />
          )}
        />
      ) : null}

      {matchingHidden.length > 0 ? (
        <CappedSection
          title="Hidden co-change"
          items={matchingHidden}
          renderItem={(h) => {
            const pct = Math.round(h.coupling_score * 100);
            return (
              <IssueCard
                key={`${h.file_a}:${h.file_b}`}
                issueKey="hidden_coupling"
                tone="warning"
                pillLabel={`${pct}% edited together`}
                visual={{
                  kind: "pair",
                  left: shortName(h.file_a),
                  right: shortName(h.file_b),
                  badge: `${pct}% edited together`,
                  symbol: "⇄",
                }}
                agentText={formatIssueForAgent({
                  issueKey: "hidden_coupling",
                  severity: "Warning",
                  locations: [h.file_a, h.file_b],
                  detail: `${h.shared_commits} shared commits (${pct}%)`,
                })}
              />
            );
          }}
        />
      ) : null}
    </div>
  );
}

export function AtlasInspector({
  snapshot,
  findingsIndex,
  activeIssues,
  activeStory,
  node,
  edge,
  nodeTitles,
  onFocusNode,
  onFrameNode,
  onClose,
}: AtlasInspectorProps) {
  if (activeStory) {
    return (
      <FloatingPanel
        label="Issue tour"
        badge={
          <span className="atlas-pill" data-tone={activeStory.severity}>
            {activeStory.categoryLabel}
          </span>
        }
        title={<span>{activeStory.title}</span>}
        onClose={onClose}
      >
        <div className="atlas-story-list">
          {activeStory.items.map((item) => (
            <div key={item.id} className="atlas-story-item">
              {activeStory.items.length > 1 ? (
                <span className="atlas-pill" data-tone={item.severity}>
                  {item.label}
                </span>
              ) : null}
              <IssueVisualBlock visual={item.visual} />
              <div className="atlas-short-fix">{item.shortFix}</div>
            </div>
          ))}
        </div>
      </FloatingPanel>
    );
  }

  if (!node && !edge) return null;
  const title = node ? node.title : edge ? plainEdgeLabel(edge) : "Problem link";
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
          <div className="atlas-insp-actions">
            <Button type="button" className="atlas-hud-btn" onClick={() => onFrameNode(node.id)}>
              Frame on map
            </Button>
          </div>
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
