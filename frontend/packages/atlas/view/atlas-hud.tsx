import { Button } from "@ui-sdk/react/button";
import { Separator } from "@ui-sdk/react/separator";
import { Hud } from "../../../shell/hud/hud";
import type { AtlasEdgeLayer, AtlasGroupBy, AtlasZoomScale } from "../scene/types";

interface AtlasHudProps {
  readonly zoomScale: AtlasZoomScale;
  readonly onJumpScale: (scale: AtlasZoomScale) => void;
  readonly edgeLayer: AtlasEdgeLayer;
  readonly onEdgeLayerChange: (value: AtlasEdgeLayer) => void;
  readonly groupBy: AtlasGroupBy;
  readonly onGroupByChange: (value: AtlasGroupBy) => void;
  readonly hideTests: boolean;
  readonly onHideTestsChange: (value: boolean) => void;
  readonly focusMode: boolean;
  readonly onFocusModeChange: (value: boolean) => void;
  readonly hasActiveFilter: boolean;
  readonly totalNodes: number;
  readonly highlightedCount: number | null;
}

const SCALE_OPTIONS: readonly { readonly scale: AtlasZoomScale; readonly label: string }[] = [
  { scale: "overview", label: "Overview" },
  { scale: "files", label: "Files" },
  { scale: "symbols", label: "Symbols" },
];

const EDGE_OPTIONS: readonly { readonly value: AtlasEdgeLayer; readonly label: string }[] = [
  { value: "focus", label: "On focus" },
  { value: "api", label: "API" },
  { value: "issues", label: "Issues" },
  { value: "all", label: "All" },
];

const GROUP_OPTIONS: readonly { readonly value: AtlasGroupBy; readonly label: string }[] = [
  { value: "folders", label: "Folders" },
  { value: "feature", label: "Feature" },
  { value: "health", label: "Health" },
  { value: "language", label: "Language" },
];

const NOOP_RENAME = async () => null;

function parseGroupBy(value: string): AtlasGroupBy {
  if (value === "feature" || value === "health" || value === "language") return value;
  return "folders";
}

function parseEdgeLayer(value: string): AtlasEdgeLayer {
  if (value === "api" || value === "issues" || value === "all") return value;
  return "focus";
}

export function AtlasHud(props: AtlasHudProps) {
  const {
    zoomScale,
    onJumpScale,
    edgeLayer,
    onEdgeLayerChange,
    groupBy,
    onGroupByChange,
    hideTests,
    onHideTestsChange,
    focusMode,
    onFocusModeChange,
    hasActiveFilter,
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
      lead={
        <div className="atlas-hud-group">
          {SCALE_OPTIONS.map((item) => {
            const active = zoomScale === item.scale;
            return (
              <Button
                key={item.scale}
                type="button"
                className="atlas-hud-btn"
                aria-pressed={active}
                data-active={active ? "" : undefined}
                onClick={() => onJumpScale(item.scale)}
              >
                {item.label}
              </Button>
            );
          })}
        </div>
      }
      tools={
        <div className="atlas-hud-group">
          <Separator orientation="vertical" />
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
          <label className="atlas-hud-select-wrap">
            <span className="atlas-hud-label">Group</span>
            <select
              className="atlas-hud-select"
              aria-label="Group by"
              value={groupBy}
              onChange={(event) => onGroupByChange(parseGroupBy(event.target.value))}
            >
              {GROUP_OPTIONS.map((opt) => (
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
          <Button
            type="button"
            className="atlas-hud-btn"
            disabled={!hasActiveFilter && !focusMode}
            aria-pressed={focusMode}
            data-active={focusMode ? "" : undefined}
            onClick={() => onFocusModeChange(!focusMode)}
          >
            Focus
          </Button>
        </div>
      }
      actions={<span className="atlas-hud-stats">{statsText}</span>}
    />
  );
}
