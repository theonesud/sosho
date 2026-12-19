import { useMemo } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { IconTip } from "../../../shell/ui/primitives";
import {
  formatIssueForAgent,
  healthVerdict,
  ISSUE_BUSINESS_META,
  type OverviewGroupKey,
  overviewByKey,
  plainEdgeLabel,
} from "../model/business-copy";
import {
  countBucketErrors,
  countBucketFindings,
  type FindingsBucket,
  type FindingsIndex,
  findingsForNode,
} from "../model/findings-index";
import { canonicalKindLabel, isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { IssueStory, IssueStoryItem } from "../model/tour";
import { countLine, type GroupCounts } from "../model/trail";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { CardDetail, ShowAll, useCardDetail } from "./atlas-card-detail";
import { CappedSection, IssueCard } from "./atlas-inspector-cards";
import { EdgeDetails } from "./atlas-inspector-edge";
import { OverviewIssuesPanel } from "./atlas-inspector-overview";
import { TourStoryPanel } from "./atlas-inspector-tour";

interface AtlasInspectorProps {
  readonly snapshot: AtlasSnapshot;
  readonly findingsIndex: FindingsIndex;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly activeStory?: IssueStory | null | undefined;
  readonly activeOverview?: OverviewGroupKey | null | undefined;
  readonly node: AtlasGraphNode | null;
  readonly edge: AtlasGraphEdge | null;
  readonly nodeTitles: ReadonlyMap<string, string>;
  readonly onFocusNode: (id: string) => void;
  readonly onFocusItem?: ((item: IssueStoryItem) => void) | undefined;
  readonly onFrame: () => void;
  readonly onBack?: (() => void) | undefined;
  readonly counts: GroupCounts;
  readonly stepLabel: string | null;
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
          hint={ISSUE_BUSINESS_META.type_drift.shortFix}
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
          hint={ISSUE_BUSINESS_META.broken_call.shortFix}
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
          hint={ISSUE_BUSINESS_META.arch_violations.shortFix}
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
          hint={ISSUE_BUSINESS_META.cycles.shortFix}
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
          hint={ISSUE_BUSINESS_META.complexity.shortFix}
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

  if (bucket.securityIssues.length > 0) {
    sections.push({
      key: "security_issues",
      node: (
        <CappedSection
          key="security_issues"
          title="Security and package risks"
          hint={ISSUE_BUSINESS_META.security_issues.shortFix}
          items={bucket.securityIssues}
          renderItem={(s) => {
            const tone = s.severity === "danger" ? "danger" : "warning";
            return (
              <IssueCard
                key={`${s.rule}:${s.file}:${s.line}:${s.detail}`}
                issueKey="security_issues"
                tone={tone}
                pillLabel={issueLabel(s.rule)}
                visual={{ kind: "status", item: s.detail, badge: issueLabel(s.rule), tone }}
                agentText={formatIssueForAgent({
                  issueKey: "security_issues",
                  title: issueLabel(s.rule),
                  severity: tone === "danger" ? "Error" : "Warning",
                  locations: [`${s.file}:${s.line}`],
                  detail: s.detail,
                })}
              />
            );
          }}
        />
      ),
    });
  }

  if (bucket.prodErrors.length > 0) {
    sections.push({
      key: "prod_errors",
      node: (
        <CappedSection
          key="prod_errors"
          title="Production errors"
          hint={ISSUE_BUSINESS_META.prod_errors.shortFix}
          items={bucket.prodErrors}
          renderItem={(pe) => (
            <IssueCard
              key={`${pe.source}:${pe.file}:${pe.line}:${pe.message}`}
              issueKey="prod_errors"
              tone="danger"
              pillLabel={`${pe.count}x ${pe.source}`}
              visual={{
                kind: "stats",
                stats: [
                  { label: "Message", value: pe.message },
                  { label: "Hits", value: `${pe.count}`, risky: true },
                ],
              }}
              agentText={formatIssueForAgent({
                issueKey: "prod_errors",
                severity: "Error",
                locations: [`${pe.file}:${pe.line}`],
                detail: `${pe.count}x: ${pe.message}`,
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
  readonly onFocusNode: (id: string) => void;
}): SectionEntry[] {
  const { bucket, file, onFocusNode } = options;
  const sections: SectionEntry[] = [];

  if (bucket.orphanEndpoints.length > 0) {
    sections.push({
      key: "orphan_endpoint",
      node: (
        <CappedSection
          key="orphan_endpoint"
          title="Unused endpoints"
          hint={ISSUE_BUSINESS_META.orphan_endpoint.shortFix}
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

  if (bucket.hotspots.length > 0) {
    const sortedHotspots = [...bucket.hotspots].sort((a, b) => b.score - a.score);
    sections.push({
      key: "hotspots",
      node: (
        <CappedSection
          key="hotspots"
          title="Hotspots"
          hint={ISSUE_BUSINESS_META.hotspots.shortFix}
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
              jumpTo={h.path !== file ? h.path : undefined}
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
          hint={ISSUE_BUSINESS_META.duplicates.shortFix}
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
          hint={ISSUE_BUSINESS_META.unused_code.shortFix}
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
          hint={ISSUE_BUSINESS_META.env_drift.shortFix}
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
          hint={ISSUE_BUSINESS_META.untested.shortFix}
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
          hint={ISSUE_BUSINESS_META.hidden_coupling.shortFix}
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
          hint={ISSUE_BUSINESS_META.config_drift.shortFix}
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
          hint={ISSUE_BUSINESS_META.doc_drift.shortFix}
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

  if (bucket.perfIssues.length > 0) {
    sections.push({
      key: "perf_issues",
      node: (
        <CappedSection
          key="perf_issues"
          title="Performance and size risks"
          hint={ISSUE_BUSINESS_META.perf_issues.shortFix}
          items={bucket.perfIssues}
          renderItem={(p) => (
            <IssueCard
              key={`${p.rule}:${p.file}:${p.line}:${p.detail}`}
              issueKey="perf_issues"
              tone="warning"
              pillLabel={issueLabel(p.rule)}
              visual={{
                kind: "status",
                item: p.detail,
                badge: issueLabel(p.rule),
                tone: "warning",
              }}
              agentText={formatIssueForAgent({
                issueKey: "perf_issues",
                title: issueLabel(p.rule),
                severity: "Warning",
                locations: [`${p.file}:${p.line}`],
                detail: p.detail,
              })}
            />
          )}
        />
      ),
    });
  }

  if (bucket.a11yIssues.length > 0) {
    sections.push({
      key: "a11y_issues",
      node: (
        <CappedSection
          key="a11y_issues"
          title="Accessibility gaps"
          hint={ISSUE_BUSINESS_META.a11y_issues.shortFix}
          items={bucket.a11yIssues}
          renderItem={(a) => (
            <IssueCard
              key={`${a.rule}:${a.file}:${a.line}:${a.detail}`}
              issueKey="a11y_issues"
              tone="warning"
              pillLabel={issueLabel(a.rule)}
              visual={{
                kind: "status",
                item: a.detail,
                badge: issueLabel(a.rule),
                tone: "warning",
              }}
              agentText={formatIssueForAgent({
                issueKey: "a11y_issues",
                title: issueLabel(a.rule),
                severity: "Warning",
                locations: [`${a.file}:${a.line}`],
                detail: a.detail,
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
  const mod = file ? findingsIndex.moduleByFile.get(file) : undefined;

  const { primary, otherFile } = useMemo(
    () => findingsForNode(findingsIndex, node),
    [findingsIndex, node],
  );

  const errorSections = buildErrorSections({ bucket: primary, file, onFocusNode });
  const warningSections = buildWarningSections({ bucket: primary, file, onFocusNode });
  const allSections = [...errorSections, ...warningSections];
  const detail = useCardDetail();
  const ordered = [
    ...allSections.filter((s) => activeIssues.has(s.key)),
    ...allSections.filter((s) => !activeIssues.has(s.key)),
  ];
  const shownSections = detail.open ? ordered : ordered.slice(0, 1);
  const otherSections = otherFile
    ? [
        ...buildErrorSections({ bucket: otherFile, file, onFocusNode }),
        ...buildWarningSections({ bucket: otherFile, file, onFocusNode }),
      ]
    : [];

  const errorCount = countBucketErrors(primary, Boolean(mod?.god));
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

      {shownSections.map((s) => s.node)}
      {ordered.length > 1 ? <ShowAll total={ordered.length} shown={shownSections.length} /> : null}

      {allSections.length === 0 && !mod?.god ? (
        <p className="atlas-meta">No issues in this area.</p>
      ) : null}

      {detail.open && otherSections.length > 0 && otherFile ? (
        <details className="atlas-insp-details">
          <summary>Other findings in file ({countBucketFindings(otherFile)})</summary>
          <div className="atlas-insp-details-body">{otherSections.map((s) => s.node)}</div>
        </details>
      ) : null}
    </div>
  );
}

function CardActions({
  onBack,
  onFrame,
}: {
  readonly onBack: (() => void) | undefined;
  readonly onFrame: () => void;
}) {
  return (
    <>
      {onBack ? <IconTip icon="back" label="Back" onClick={onBack} /> : null}
      <IconTip icon="map" label="Frame on map" onClick={onFrame} />
    </>
  );
}

export function AtlasInspector({
  snapshot,
  findingsIndex,
  activeIssues,
  activeStory,
  activeOverview,
  node,
  edge,
  nodeTitles,
  onFocusNode,
  onFocusItem,
  onFrame,
  onBack,
  counts,
  stepLabel,
  onClose,
}: AtlasInspectorProps) {
  const actions = <CardActions onBack={onBack} onFrame={onFrame} />;
  if (activeStory) {
    return (
      <FloatingPanel
        label="Issue tour"
        badge={
          <span className="atlas-pill" data-tone={activeStory.severity}>
            {activeStory.categoryLabel}
            {stepLabel ? ` · ${stepLabel}` : ""}
          </span>
        }
        title={<span>{activeStory.title}</span>}
        actions={actions}
        onClose={onClose}
      >
        <CardDetail>
          <TourStoryPanel
            story={activeStory}
            summary={countLine(activeStory.items.length, counts)}
            onFocusItem={onFocusItem}
          />
        </CardDetail>
      </FloatingPanel>
    );
  }

  if (activeOverview && !node && !edge) {
    const meta = overviewByKey(activeOverview);
    return (
      <FloatingPanel
        label="Overview checks"
        badge={
          <span className="atlas-pill" data-tone={meta.tone}>
            Overview
          </span>
        }
        title={<span>{meta.title}</span>}
        actions={actions}
        onClose={onClose}
      >
        <CardDetail>
          <OverviewIssuesPanel
            snapshot={snapshot}
            overviewKey={activeOverview}
            onFocusNode={onFocusNode}
          />
        </CardDetail>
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
      actions={actions}
      onClose={onClose}
    >
      <CardDetail>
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
      </CardDetail>
    </FloatingPanel>
  );
}
