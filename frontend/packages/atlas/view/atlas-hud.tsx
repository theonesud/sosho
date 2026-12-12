import { Hud } from "../../../shell/hud/hud";

interface AtlasHudProps {
  readonly totalNodes: number;
  readonly highlightedCount: number | null;
}

const NOOP_RENAME = async () => null;

export function AtlasHud({ totalNodes, highlightedCount }: AtlasHudProps) {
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
      tools={null}
      actions={<span className="atlas-hud-stats">{statsText}</span>}
    />
  );
}
