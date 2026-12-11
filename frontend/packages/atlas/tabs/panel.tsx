import { Button } from "@ui-sdk/react/button";
import { navigate, useRoute } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { TextField } from "../../../shell/ui/controls";
import { IconTip } from "../../../shell/ui/primitives";
import { type AtlasView, isAtlasRoute } from "../model/route";
import { useAtlas } from "./atlas-context";

const VIEWS: readonly {
  readonly id: AtlasView;
  readonly label: string;
  readonly countKey: readonly string[];
}[] = [
  {
    id: "architecture",
    label: "Architecture",
    countKey: ["arch_violations", "cycles", "god_modules"],
  },
  {
    id: "drift",
    label: "API and type drift",
    countKey: ["type_drift", "orphan_endpoints", "broken_calls"],
  },
  {
    id: "hotspots",
    label: "Hotspots",
    countKey: ["complex_functions", "duplicates", "diagnostics"],
  },
];

function sumCounts(counts: Readonly<Record<string, number>>, keys: readonly string[]): number {
  let total = 0;
  for (const key of keys) total += counts[key] ?? 0;
  return total;
}

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const { state, refresh, query, setQuery } = useAtlas();

  const openView = (view: AtlasView, unit: string | null = null) => {
    navigate({ kind: "atlas", view, unit, node: null });
  };

  if (!active) return null;

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const counts = snapshot?.meta.counts ?? {};

  return (
    <div className="atlas-pane">
      <div className="wp-head">
        <Button type="button" onClick={() => openView("architecture")}>
          Open Atlas
        </Button>
        <IconTip icon="refresh" label="Refresh snapshot" onClick={refresh} />
      </div>

      {snapshot ? (
        <div className="atlas-meta">
          <span>
            {snapshot.meta.deep ? "Deep" : "Fast"} · {formatTimestamp(snapshot.meta.generated_at)}
          </span>
        </div>
      ) : null}

      <div className="atlas-section-label">Views</div>
      <div className="atlas-view-list">
        {VIEWS.map((view) => {
          const isCurrent = atlasRoute?.view === view.id;
          const count = sumCounts(counts, view.countKey);
          return (
            <button
              key={view.id}
              type="button"
              className="atlas-nav-row"
              data-active={isCurrent ? "" : undefined}
              onClick={() => openView(view.id, atlasRoute?.unit ?? null)}
            >
              <span>{view.label}</span>
              <span className="atlas-badge-count">{count}</span>
            </button>
          );
        })}
      </div>

      <TextField
        label="Filter nodes"
        value={query}
        placeholder="Filter path or unit"
        onChange={setQuery}
      />

      {snapshot ? (
        <>
          <div className="atlas-section-label">Units</div>
          <div className="atlas-unit-list">
            <button
              type="button"
              className="atlas-nav-row"
              data-active={atlasRoute !== null && atlasRoute.unit === null ? "" : undefined}
              onClick={() => openView(atlasRoute?.view ?? "architecture", null)}
            >
              <span>All units</span>
              <span className="atlas-badge-count">{snapshot.units.length}</span>
            </button>
            {snapshot.units.map((unit) => (
              <button
                key={unit.unit}
                type="button"
                className="atlas-nav-row"
                data-active={atlasRoute?.unit === unit.unit ? "" : undefined}
                onClick={() =>
                  openView(
                    atlasRoute?.view === "drift"
                      ? "architecture"
                      : (atlasRoute?.view ?? "architecture"),
                    unit.unit,
                  )
                }
              >
                <span className="atlas-unit-name">{unit.unit}</span>
                <span className="atlas-badge-count">{unit.file_count}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
