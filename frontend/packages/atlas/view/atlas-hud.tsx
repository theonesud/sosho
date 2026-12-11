import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { navigate } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import { IconTip } from "../../../shell/ui/primitives";
import type { AtlasRoute, AtlasView } from "../model/route";

interface AtlasHudProps {
  readonly route: AtlasRoute;
  readonly issuesOnly: boolean;
  readonly onIssuesOnlyChange: (value: boolean) => void;
  readonly blastEnabled: boolean;
  readonly onBlastEnabledChange: (value: boolean) => void;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly onRefresh: () => void;
}

const VIEW_LABELS: readonly { readonly id: AtlasView; readonly label: string }[] = [
  { id: "architecture", label: "Architecture" },
  { id: "drift", label: "API Drift" },
  { id: "hotspots", label: "Hotspots" },
];

const NOOP_RENAME = async () => null;

export function AtlasHud({
  route,
  issuesOnly,
  onIssuesOnlyChange,
  blastEnabled,
  onBlastEnabledChange,
  nodeCount,
  edgeCount,
  onRefresh,
}: AtlasHudProps) {
  const title = route.unit ? `Atlas · ${route.unit}` : "Atlas";
  return (
    <Hud
      label="Atlas"
      name={title}
      version={null}
      dirty={false}
      readOnlyName
      onRename={NOOP_RENAME}
      lead={
        <div className="atlas-hud-group">
          <SegmentedControl
            aria-label="Atlas view"
            value={route.view}
            onValueChange={(value) => {
              const view = value as AtlasView;
              navigate({
                kind: "atlas",
                view,
                unit: view === "drift" ? null : route.unit,
                node: null,
              });
            }}
          >
            <SegmentedControlIndicator />
            {VIEW_LABELS.map((item) => (
              <SegmentedControlItem key={item.id} value={item.id}>
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          {route.unit ? (
            <Button
              type="button"
              onClick={() => navigate({ kind: "atlas", view: route.view, unit: null, node: null })}
            >
              All units
            </Button>
          ) : null}
        </div>
      }
      tools={
        <div className="atlas-hud-group">
          <Button
            type="button"
            aria-pressed={issuesOnly}
            data-active={issuesOnly ? "" : undefined}
            onClick={() => onIssuesOnlyChange(!issuesOnly)}
          >
            Issues only
          </Button>
          <Button
            type="button"
            aria-pressed={blastEnabled}
            data-active={blastEnabled ? "" : undefined}
            onClick={() => onBlastEnabledChange(!blastEnabled)}
          >
            Blast radius
          </Button>
          <IconTip icon="refresh" label="Refresh snapshot" onClick={onRefresh} />
        </div>
      }
      actions={
        <span className="atlas-hud-stats">
          {nodeCount} nodes · {edgeCount} edges
        </span>
      }
    />
  );
}
