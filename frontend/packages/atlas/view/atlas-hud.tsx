import { Button } from "@ui-sdk/react/button";
import { navigate } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import type { AtlasRoute } from "../model/route";

interface AtlasHudProps {
  readonly route: AtlasRoute;
  readonly issuesOnly: boolean;
  readonly onIssuesOnlyChange: (value: boolean) => void;
  readonly showAllWires: boolean;
  readonly onShowAllWiresChange: (value: boolean) => void;
  readonly nodeCount: number;
  readonly edgeCount: number;
}

const NOOP_RENAME = async () => null;

export function AtlasHud({
  route,
  issuesOnly,
  onIssuesOnlyChange,
  showAllWires,
  onShowAllWiresChange,
  nodeCount,
  edgeCount,
}: AtlasHudProps) {
  const title = route.file
    ? (route.file.split("/").pop() ?? "Atlas")
    : route.unit
      ? `Atlas · ${route.unit}`
      : "Atlas";
  return (
    <Hud
      label="Atlas"
      name={title}
      version={null}
      dirty={false}
      readOnlyName
      onRename={NOOP_RENAME}
      lead={
        route.unit || route.file ? (
          <div className="atlas-hud-group">
            <Button
              type="button"
              onClick={() => navigate({ kind: "atlas", unit: null, file: null, node: null })}
            >
              All areas
            </Button>
            {route.file && route.unit ? (
              <Button
                type="button"
                onClick={() =>
                  navigate({ kind: "atlas", unit: route.unit, file: null, node: null })
                }
              >
                {route.unit}
              </Button>
            ) : null}
          </div>
        ) : null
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
            aria-pressed={showAllWires}
            data-active={showAllWires ? "" : undefined}
            onClick={() => onShowAllWiresChange(!showAllWires)}
          >
            All wires
          </Button>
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
