import { Button } from "@ui-sdk/react/button";
import { Hud } from "../../../shell/hud/hud";
import type { AtlasEdgeLayer } from "../scene/types";

interface AtlasHudProps {
  readonly edgeLayer: AtlasEdgeLayer;
  readonly onEdgeLayerChange: (value: AtlasEdgeLayer) => void;
  readonly hideTests: boolean;
  readonly onHideTestsChange: (value: boolean) => void;
  readonly totalNodes: number;
  readonly highlightedCount: number | null;
}

const EDGE_OPTIONS: readonly { readonly value: AtlasEdgeLayer; readonly label: string }[] = [
  { value: "focus", label: "On focus" },
  { value: "api", label: "API" },
  { value: "issues", label: "Issues" },
  { value: "all", label: "All" },
];

const NOOP_RENAME = async () => null;

function parseEdgeLayer(value: string): AtlasEdgeLayer {
  if (value === "api" || value === "issues" || value === "all") return value;
  return "focus";
}

export function AtlasHud(props: AtlasHudProps) {
  const {
    edgeLayer,
    onEdgeLayerChange,
    hideTests,
    onHideTestsChange,
    totalNodes,
    highlightedCount,
  } = props;
  const statsText =
    highlightedCount !== null ? `${highlightedCount} / ${totalNodes} nodes` : `${totalNodes} nodes`;

  return (
    <Hud
      label="Atlas"
      name="Atlas"
      version={null}
      dirty={false}
      readOnlyName
      onRename={NOOP_RENAME}
      lead={null}
      tools={
        <div className="atlas-hud-group">
          <label className="atlas-hud-select-wrap">
            <span className="atlas-hud-label">Edges</span>
            <select
              className="atlas-hud-select"
              aria-label="Edge layer"
              value={edgeLayer}
              onChange={(event) => onEdgeLayerChange(parseEdgeLayer(event.target.value))}
            >
              {EDGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            className="atlas-hud-btn"
            aria-pressed={hideTests}
            data-active={hideTests ? "" : undefined}
            onClick={() => onHideTestsChange(!hideTests)}
          >
            Hide tests
          </Button>
        </div>
      }
      actions={<span className="atlas-hud-stats">{statsText}</span>}
    />
  );
}
