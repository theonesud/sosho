import { NodeShell } from "../../../shell/canvas/node-shell";
import { Icon, type IconName } from "../../../shell/ui/primitives";
import type { AtlasGraphNode, AtlasNodeKind } from "../scene/types";

const KIND_ICON: Readonly<Record<AtlasNodeKind, IconName>> = {
  group: "nested",
  unit: "nested",
  module: "code",
};

export type BlastRole = "selected" | "upstream" | "downstream" | "dim" | null;

interface AtlasNodeProps {
  readonly node: AtlasGraphNode;
  readonly selected: boolean;
  readonly dimmed: boolean;
  readonly blastRole: BlastRole;
  readonly onSelect: () => void;
  readonly onDrillUnit?: ((unit: string) => void) | undefined;
}

export function AtlasNode({
  node,
  selected,
  dimmed,
  blastRole,
  onSelect,
  onDrillUnit,
}: AtlasNodeProps) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click drills into the unit
    <div
      className="atlas-node-wrap"
      data-press="none"
      onDoubleClick={
        node.kind === "unit" && onDrillUnit
          ? (event) => {
              event.stopPropagation();
              onDrillUnit(node.id);
            }
          : undefined
      }
    >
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
          ...(dimmed ? { "data-dim": "" } : {}),
          ...(blastRole ? { "data-blast": blastRole } : {}),
        }}
        chip={<Icon name={KIND_ICON[node.kind]} size={14} />}
        extras={null}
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
    </div>
  );
}
