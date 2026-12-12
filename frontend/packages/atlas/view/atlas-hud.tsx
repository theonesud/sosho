import { Hud } from "../../../shell/hud/hud";
import type { AtlasRoute } from "../model/route";

interface AtlasHudProps {
  readonly route: AtlasRoute;
  readonly nodeCount: number;
  readonly edgeCount: number;
}

const NOOP_RENAME = async () => null;

export function AtlasHud({ route, nodeCount, edgeCount }: AtlasHudProps) {
  void route;
  return (
    <Hud
      label="Atlas"
      name="Atlas"
      version={null}
      dirty={false}
      readOnlyName
      onRename={NOOP_RENAME}
      lead={null}
      tools={null}
      actions={
        <span className="atlas-hud-stats">
          {nodeCount} nodes · {edgeCount} edges
        </span>
      }
    />
  );
}
