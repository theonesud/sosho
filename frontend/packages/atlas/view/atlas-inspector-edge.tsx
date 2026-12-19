import { formatIssueForAgent } from "../model/business-copy";
import { matchingCyclesForEdge, matchingHiddenCouplingForEdge } from "../model/findings-index";
import { isRealTypeDrift, issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import type { AtlasGraphEdge } from "../scene/types";
import { CappedSection, IssueCard } from "./atlas-inspector-cards";

function shortName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function EdgeDetails({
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
                jumpTo={edge.to}
                onFocusNode={onFocusNode}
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
              jumpTo={edge.to}
              onFocusNode={onFocusNode}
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
              jumpTo={edge.to}
              onFocusNode={onFocusNode}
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
              jumpTo={edge.to}
              onFocusNode={onFocusNode}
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
                jumpTo={edge.to}
                onFocusNode={onFocusNode}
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
