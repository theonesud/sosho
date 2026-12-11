import { Button } from "@ui-sdk/react/button";
import { navigate, useRoute } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { TextField } from "../../../shell/ui/controls";
import { IconTip } from "../../../shell/ui/primitives";
import { isRealTypeDrift, issueLabel } from "../model/labels";
import { type AtlasView, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { useAtlas } from "./atlas-context";

interface IssueLink {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly view: AtlasView;
  readonly unit: string | null;
  readonly node: string | null;
}

function shortName(path: string): string {
  const parts = path.split("/");
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function collectIssues(snapshot: AtlasSnapshot): {
  readonly contracts: readonly IssueLink[];
  readonly architecture: readonly IssueLink[];
  readonly health: readonly IssueLink[];
  readonly unused: readonly IssueLink[];
} {
  const contracts: IssueLink[] = [];
  const seenContract = new Set<string>();
  for (const row of snapshot.type_drift) {
    if (!isRealTypeDrift(row.issue)) continue;
    const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
    const key = `drift:${routeKey}:${row.field}`;
    if (seenContract.has(key)) continue;
    seenContract.add(key);
    contracts.push({
      key,
      label: `${row.field} · ${issueLabel(row.issue)}`,
      detail: routeKey,
      view: "drift",
      unit: null,
      node: `be:${routeKey}`,
    });
  }
  for (const row of snapshot.api_drift) {
    if (row.issue !== "broken_call") continue;
    contracts.push({
      key: `broken:${row.path_norm}:${row.line}`,
      label: `${row.method ?? "ANY"} ${row.path_norm}`,
      detail: `${shortName(row.file)}:${row.line}`,
      view: "drift",
      unit: null,
      node: null,
    });
  }

  const unitOf = new Map(snapshot.modules.map((m) => [m.path, m.unit]));
  const architecture: IssueLink[] = [];
  for (const row of snapshot.arch_violations) {
    const unit = unitOf.get(row.src) ?? null;
    architecture.push({
      key: `arch:${row.src}:${row.dst}:${row.line}`,
      label: `${issueLabel(row.rule)} · ${shortName(row.src)}`,
      detail: `to ${shortName(row.dst)}`,
      view: "architecture",
      unit,
      node: row.src,
    });
  }
  for (const mod of snapshot.modules) {
    if (!mod.god) continue;
    architecture.push({
      key: `god:${mod.path}`,
      label: `Overloaded · ${shortName(mod.path)}`,
      detail: `${mod.fan_in} callers · ${mod.fan_out} deps`,
      view: "architecture",
      unit: mod.unit,
      node: mod.path,
    });
  }

  const health: IssueLink[] = snapshot.hotspots.slice(0, 6).map((spot) => ({
    key: `hot:${spot.path}`,
    label: shortName(spot.path),
    detail: `priority ${Math.round(spot.score)} · ${spot.commits} commits`,
    view: "hotspots",
    unit: null,
    node: spot.path,
  }));

  const unused: IssueLink[] = snapshot.api_drift
    .filter((row) => row.issue === "orphan_endpoint")
    .map((row) => {
      const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
      return {
        key: `orphan:${routeKey}`,
        label: routeKey,
        detail: `${shortName(row.file)}:${row.line}`,
        view: "drift",
        unit: null,
        node: `be:${routeKey}`,
      };
    });

  return { contracts, architecture, health, unused };
}

function IssueGroup({
  title,
  items,
  emptyLabel,
  activeNode,
  onSelect,
}: {
  readonly title: string;
  readonly items: readonly IssueLink[];
  readonly emptyLabel: string;
  readonly activeNode: string | null;
  readonly onSelect: (item: IssueLink) => void;
}) {
  return (
    <div className="atlas-issue-group">
      <div className="atlas-section-label">
        <span>{title}</span>
        <span className="atlas-badge-count">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="atlas-meta">{emptyLabel}</div>
      ) : (
        <div className="atlas-view-list">
          {items.slice(0, 6).map((item) => (
            <button
              key={item.key}
              type="button"
              className="atlas-nav-row"
              data-active={activeNode !== null && activeNode === item.node ? "" : undefined}
              onClick={() => onSelect(item)}
            >
              <span className="atlas-issue-text">
                <span className="atlas-unit-name">{item.label}</span>
                <span className="atlas-issue-detail">{item.detail}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const { state, refresh, query, setQuery } = useAtlas();

  if (!active) return null;

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const issues = snapshot ? collectIssues(snapshot) : null;
  const deadCount = snapshot?.dead_symbols.length ?? 0;

  const openIssue = (item: IssueLink) => {
    navigate({ kind: "atlas", view: item.view, unit: item.unit, node: item.node });
  };

  return (
    <div className="atlas-pane">
      <div className="wp-head">
        {atlasRoute ? (
          <TextField
            label="Filter nodes"
            value={query}
            placeholder="Filter path or area"
            onChange={setQuery}
          />
        ) : (
          <Button
            type="button"
            onClick={() =>
              navigate({ kind: "atlas", view: "architecture", unit: null, node: null })
            }
          >
            Open System map
          </Button>
        )}
        <IconTip icon="refresh" label="Refresh snapshot" onClick={refresh} />
      </div>

      {snapshot ? (
        <div className="atlas-meta">
          {snapshot.meta.deep ? "Deep scan" : "Fast scan"} ·{" "}
          {formatTimestamp(snapshot.meta.generated_at)}
        </div>
      ) : null}

      {issues ? (
        <div className="atlas-unit-list">
          <IssueGroup
            title="Broken API contracts"
            items={issues.contracts}
            emptyLabel="No broken contracts"
            activeNode={atlasRoute?.node ?? null}
            onSelect={openIssue}
          />
          <IssueGroup
            title="Architecture rules"
            items={issues.architecture}
            emptyLabel="No rule violations"
            activeNode={atlasRoute?.node ?? null}
            onSelect={openIssue}
          />
          <IssueGroup
            title="Code health"
            items={issues.health}
            emptyLabel="No hotspots"
            activeNode={atlasRoute?.node ?? null}
            onSelect={openIssue}
          />
          <IssueGroup
            title="Unused code"
            items={issues.unused}
            emptyLabel="No unused endpoints"
            activeNode={atlasRoute?.node ?? null}
            onSelect={openIssue}
          />
          {deadCount > 0 ? (
            <div className="atlas-meta">{deadCount} unused symbols in snapshot</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
