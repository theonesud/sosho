import { formatIssueForAgent, type OverviewGroupKey } from "../model/business-copy";
import { issueLabel } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { CappedSection, IssueCard } from "./atlas-inspector-cards";

function shortName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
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
  if (overviewKey === "complexity") {
    const sorted = [...snapshot.complexity].sort((a, b) => b.value - a.value);
    return (
      <div className="atlas-insp-body">
        {sorted.length === 0 ? (
          <p className="atlas-meta">No high-complexity items found.</p>
        ) : (
          <CappedSection
            title="High complexity"
            items={sorted}
            renderItem={(c) => (
              <IssueCard
                key={`${c.issue}:${c.file}:${c.line}:${c.name}`}
                issueKey="complexity"
                tone="danger"
                pillLabel={`${issueLabel(c.issue)} (${c.value})`}
                visual={{
                  kind: "stats",
                  stats: [
                    { label: "File", value: shortName(c.file) },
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
                jumpTo={c.file}
                onFocusNode={onFocusNode}
              />
            )}
          />
        )}
      </div>
    );
  }

  if (overviewKey === "untested") {
    return (
      <div className="atlas-insp-body">
        {snapshot.untested.length === 0 ? (
          <p className="atlas-meta">No untested code found.</p>
        ) : (
          <CappedSection
            title="Untested code"
            items={snapshot.untested}
            renderItem={(u) => (
              <IssueCard
                key={`${u.file}:${u.line}:${u.name}`}
                issueKey="untested"
                tone="warning"
                pillLabel={shortName(u.file)}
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
                jumpTo={u.file}
                onFocusNode={onFocusNode}
              />
            )}
          />
        )}
      </div>
    );
  }

  if (overviewKey === "unused_code") {
    const items = [
      ...snapshot.dead_symbols.map((s) => ({ ...s, testOnly: false })),
      ...snapshot.test_only.map((t) => ({ ...t, testOnly: true })),
    ];
    return (
      <div className="atlas-insp-body">
        {items.length === 0 ? (
          <p className="atlas-meta">No unused code found.</p>
        ) : (
          <CappedSection
            title="Unused code"
            items={items}
            renderItem={(item) => (
              <IssueCard
                key={`${item.testOnly ? "test" : "dead"}:${item.file}:${item.line}:${item.name}`}
                issueKey="unused_code"
                tone="warning"
                pillLabel={item.testOnly ? "Tests only" : shortName(item.file)}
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
                jumpTo={item.file}
                onFocusNode={onFocusNode}
              />
            )}
          />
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
          items={snapshot.config_drift}
          renderItem={(c) => (
            <IssueCard
              key={`${c.source}:${c.line}:${c.target}`}
              issueKey="config_drift"
              tone="warning"
              pillLabel={c.kind}
              visual={{ kind: "broken_link", left: shortName(c.source), right: c.target }}
              jumpTo={c.source}
              onFocusNode={onFocusNode}
            />
          )}
        />
      ) : null}
      {nonSecretEnv.length > 0 ? (
        <CappedSection
          title="Environment variable drift"
          items={nonSecretEnv}
          renderItem={(e) => (
            <IssueCard
              key={`${e.issue}:${e.name}:${e.file}:${e.line}`}
              issueKey="env_drift"
              tone="warning"
              pillLabel={issueLabel(e.issue)}
              visual={{
                kind: "status",
                item: e.name,
                badge: shortName(e.file),
                tone: "warning",
              }}
              jumpTo={e.file}
              onFocusNode={onFocusNode}
            />
          )}
        />
      ) : null}
      {snapshot.doc_drift.length > 0 ? (
        <CappedSection
          title="Documentation drift"
          items={snapshot.doc_drift}
          renderItem={(d) => (
            <IssueCard
              key={`${d.doc}:${d.line}:${d.target}`}
              issueKey="doc_drift"
              tone="warning"
              pillLabel={d.kind}
              visual={{ kind: "broken_link", left: shortName(d.doc), right: d.target }}
              jumpTo={d.doc}
              onFocusNode={onFocusNode}
            />
          )}
        />
      ) : null}
    </div>
  );
}
