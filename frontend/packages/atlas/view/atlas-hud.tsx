import { Button } from "@ui-sdk/react/button";
import { navigate } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import type { AtlasRoute } from "../model/route";

interface AtlasHudProps {
  readonly route: AtlasRoute;
  readonly issuesOnly: boolean;
  readonly onIssuesOnlyChange: (value: boolean) => void;
  readonly showTests: boolean;
  readonly onShowTestsChange: (value: boolean) => void;
  readonly showHints: boolean;
  readonly onShowHintsChange: (value: boolean) => void;
  readonly nodeCount: number;
  readonly edgeCount: number;
}

const NOOP_RENAME = async () => null;

export function AtlasHud({
  route,
  issuesOnly,
  onIssuesOnlyChange,
  showTests,
  onShowTestsChange,
  showHints,
  onShowHintsChange,
  nodeCount,
  edgeCount,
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
        route.unit ? (
          <Button type="button" onClick={() => navigate({ kind: "atlas", unit: null, node: null })}>
            All areas
          </Button>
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
            aria-pressed={showTests}
            data-active={showTests ? "" : undefined}
            onClick={() => onShowTestsChange(!showTests)}
          >
            Show tests
          </Button>
          <Button
            type="button"
            aria-pressed={showHints}
            data-active={showHints ? "" : undefined}
            onClick={() => onShowHintsChange(!showHints)}
          >
            Show hints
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
