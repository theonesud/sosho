import { NodeShell } from "../../../shell/canvas/node-shell";
import { Icon, type IconName } from "../../../shell/ui/primitives";
import type { AtlasGraphNode, AtlasNodeKind } from "../scene/types";

const KIND_ICON: Readonly<Record<AtlasNodeKind, IconName>> = {
  unit: "nested",
  module: "code",
  frontend: "play",
  backend: "workflow",
  hotspot: "warning",
};

export type BlastRole = "selected" | "upstream" | "downstream" | "dim" | null;

interface AtlasNodeProps {
  readonly node: AtlasGraphNode;
  readonly selected: boolean;
  readonly blastRole: BlastRole;
  readonly onSelect: () => void;
  readonly onDrillUnit?: ((unit: string) => void) | undefined;
}

export function AtlasNode({ node, selected, blastRole, onSelect, onDrillUnit }: AtlasNodeProps) {
  return (
    <NodeShell
      path={node.id}
      kind={node.kind}
      label={node.title}
      rect={node.rect}
      headerHeight={36}
      selected={selected}
      framed={false}
      className="atlas-node"
      attrs={{
        "data-severity": node.severity,
        ...(blastRole ? { "data-blast": blastRole } : {}),
      }}
      chip={<Icon name={KIND_ICON[node.kind]} size={14} />}
      extras={
        node.kind === "unit" && onDrillUnit ? (
          <button
            type="button"
            className="atlas-drill-btn"
            onClick={(event) => {
              event.stopPropagation();
              onDrillUnit(node.id);
            }}
          >
            Files
          </button>
        ) : null
      }
      onSelect={onSelect}
    >
      <div className="atlas-node-body">
        <div className="atlas-node-sub">{node.subtitle}</div>
        {node.badges.length > 0 ? (
          <div className="atlas-node-badges">
            {node.badges.map((badge) => (
              <span key={badge.label} className="atlas-pill" data-tone={badge.tone}>
                {badge.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </NodeShell>
  );
}
