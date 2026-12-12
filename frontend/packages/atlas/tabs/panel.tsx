import { useEffect, useState } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { TextField } from "../../../shell/ui/controls";
import { isRealTypeDrift } from "../model/labels";
import { isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { useAtlas } from "./atlas-context";

interface IssueTarget {
  readonly unit: string | null;
  readonly node: string;
}

function collectIssueTargets(snapshot: AtlasSnapshot): {
  readonly contracts: readonly IssueTarget[];
  readonly architecture: readonly IssueTarget[];
  readonly health: readonly IssueTarget[];
  readonly unused: readonly IssueTarget[];
} {
  const unitOf = new Map(snapshot.modules.map((m) => [m.path, m.unit]));

  const contracts: IssueTarget[] = [];
  const seenContract = new Set<string>();
  for (const row of snapshot.type_drift) {
    if (!isRealTypeDrift(row.issue)) continue;
    const key = `${row.b_file}:${row.path_norm}`;
    if (seenContract.has(key)) continue;
    seenContract.add(key);
    contracts.push({ unit: unitOf.get(row.b_file) ?? null, node: row.b_file });
  }
  for (const row of snapshot.api_drift) {
    if (row.issue === "broken_call") {
      contracts.push({ unit: unitOf.get(row.file) ?? null, node: row.file });
    }
  }

  const architecture: IssueTarget[] = [];
  for (const row of snapshot.arch_violations) {
    architecture.push({ unit: unitOf.get(row.src) ?? null, node: row.src });
  }
  for (const mod of snapshot.modules) {
    if (mod.god) architecture.push({ unit: mod.unit, node: mod.path });
  }

  const health: IssueTarget[] = snapshot.hotspots.slice(0, 12).map((spot) => ({
    unit: spot.unit,
    node: spot.path,
  }));

  const unused: IssueTarget[] = snapshot.api_drift
    .filter((row) => row.issue === "orphan_endpoint")
    .map((row) => ({ unit: unitOf.get(row.file) ?? null, node: row.file }));

  return { contracts, architecture, health, unused };
}

function unitTone(
  unit: AtlasSnapshot["units"][number],
  mismatchUnits: ReadonlySet<string>,
  unusedUnits: ReadonlySet<string>,
): "danger" | "warning" | "ok" {
  if (mismatchUnits.has(unit.unit) || unit.god_count > 0 || unit.arch_violation_count > 0) {
    return "danger";
  }
  if (unusedUnits.has(unit.unit) || unit.diagnostic_count > 0) return "warning";
  return "ok";
}

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const { state, query, setQuery } = useAtlas();
  const [cursor, setCursor] = useState<Readonly<Record<string, number>>>({});

  useEffect(() => {
    if (active && !atlasRoute) {
      navigate({ kind: "atlas", unit: null, file: null, node: null });
    }
  }, [active, atlasRoute]);

  if (!active) return null;

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const issues = snapshot ? collectIssueTargets(snapshot) : null;

  const cycleIssue = (key: string, list: readonly IssueTarget[]) => {
    if (list.length === 0) return;
    const index = cursor[key] ?? 0;
    const target = list[index % list.length];
    if (!target) return;
    setCursor((prev) => ({ ...prev, [key]: (index + 1) % list.length }));
    navigate({ kind: "atlas", unit: target.unit, file: null, node: target.node });
  };

  const unitOf = snapshot ? new Map(snapshot.modules.map((m) => [m.path, m.unit])) : new Map();
  const mismatchUnits = new Set<string>();
  const unusedUnits = new Set<string>();
  if (snapshot) {
    for (const row of snapshot.type_drift) {
      if (!isRealTypeDrift(row.issue)) continue;
      const bUnit = unitOf.get(row.b_file);
      const fUnit = unitOf.get(row.f_file);
      if (bUnit) mismatchUnits.add(bUnit);
      if (fUnit) mismatchUnits.add(fUnit);
    }
    for (const row of snapshot.api_drift) {
      const u = unitOf.get(row.file);
      if (!u) continue;
      if (row.issue === "orphan_endpoint") unusedUnits.add(u);
    }
  }

  const needle = query.trim().toLowerCase();
  const units = (snapshot?.units ?? []).filter((u) =>
    needle ? u.unit.toLowerCase().includes(needle) : true,
  );
  const groups = [
    { label: "Frontend", items: units.filter((u) => u.unit.startsWith("frontend")) },
    { label: "Backend", items: units.filter((u) => u.unit.startsWith("backend")) },
    {
      label: "Other",
      items: units.filter((u) => !u.unit.startsWith("frontend") && !u.unit.startsWith("backend")),
    },
  ];

  const issueRows = issues
    ? [
        { key: "contracts", label: "Broken contracts", items: issues.contracts, tone: "danger" },
        { key: "arch", label: "Architecture rules", items: issues.architecture, tone: "danger" },
        { key: "health", label: "Hotspots", items: issues.health, tone: "warning" },
        { key: "unused", label: "Unused endpoints", items: issues.unused, tone: "warning" },
      ]
    : [];

  return (
    <div className="atlas-pane">
      <TextField
        label="Filter areas"
        value={query}
        placeholder="Filter area or path"
        onChange={setQuery}
      />

      {snapshot ? (
        <div className="atlas-meta">
          {snapshot.meta.deep ? "Deep scan" : "Fast scan"} ·{" "}
          {formatTimestamp(snapshot.meta.generated_at)}
        </div>
      ) : null}

      {issueRows.length > 0 ? (
        <div className="atlas-issue-group">
          <div className="atlas-section-label">Issues</div>
          <div className="atlas-view-list">
            {issueRows.map((row) => (
              <button
                key={row.key}
                type="button"
                className="atlas-nav-row"
                disabled={row.items.length === 0}
                onClick={() => cycleIssue(row.key, row.items)}
              >
                <span className="atlas-unit-name">{row.label}</span>
                <span
                  className="atlas-badge-count"
                  data-tone={row.items.length > 0 ? row.tone : undefined}
                >
                  {row.items.length}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="atlas-unit-list">
        {groups.map((group) =>
          group.items.length === 0 ? null : (
            <div key={group.label} className="atlas-issue-group">
              <div className="atlas-section-label">{group.label}</div>
              <div className="atlas-view-list">
                {group.items.map((unit) => {
                  const tone = unitTone(unit, mismatchUnits, unusedUnits);
                  const isActive = atlasRoute?.unit === unit.unit || atlasRoute?.node === unit.unit;
                  return (
                    <button
                      key={unit.unit}
                      type="button"
                      className="atlas-nav-row"
                      data-active={isActive ? "" : undefined}
                      onClick={() => {
                        if (atlasRoute?.node === unit.unit) {
                          navigate({ kind: "atlas", unit: unit.unit, file: null, node: null });
                        } else {
                          navigate({ kind: "atlas", unit: null, file: null, node: unit.unit });
                        }
                      }}
                    >
                      <span className="atlas-area-label">
                        {tone === "ok" ? null : <span className="atlas-dot" data-tone={tone} />}
                        <span className="atlas-unit-name">{unit.unit}</span>
                      </span>
                      <span className="atlas-badge-count">{unit.file_count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
