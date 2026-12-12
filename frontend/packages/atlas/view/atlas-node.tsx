import { NodeShell } from "../../../shell/canvas/node-shell";
import { Icon, type IconName } from "../../../shell/ui/primitives";
import type { AtlasGraphNode, AtlasNodeKind } from "../scene/types";

const KIND_ICON: Readonly<Record<AtlasNodeKind, IconName>> = {
  folder: "nested",
  file: "code",
  class: "workflow",
  function: "bolt",
  variable: "dot",
};

export type BlastRole = "selected" | "upstream" | "downstream" | "dim" | null;

interface AtlasNodeProps {
  readonly node: AtlasGraphNode;
  readonly selected: boolean;
  readonly dimmed: boolean;
  readonly blastRole: BlastRole;
  readonly onSelect: () => void;
  readonly onDrillUnit?: ((unit: string) => void) | undefined;
  readonly onDrillFile?: ((file: string, unit?: string) => void) | undefined;
}

export function AtlasNode({
  node,
  selected,
  dimmed,
  blastRole,
  onSelect,
  onDrillUnit,
  onDrillFile,
}: AtlasNodeProps) {
  const onDoubleClick =
    node.kind === "folder" && node.unit && onDrillUnit
      ? (event: React.MouseEvent) => {
          event.stopPropagation();
          onDrillUnit(node.unit ?? node.id);
        }
      : node.kind === "file" && node.filePath && onDrillFile
        ? (event: React.MouseEvent) => {
            event.stopPropagation();
            onDrillFile(node.filePath ?? node.id, node.unit);
          }
        : undefined;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: double-click drills into folder or file
    <div className="atlas-node-wrap" data-press="none" onDoubleClick={onDoubleClick}>
      <NodeShell
        path={node.id}
        kind={node.kind}
        label={node.title}
        rect={node.rect}
        headerHeight={38}
        selected={selected}
        framed={false}
        className="atlas-node"
        attrs={{
          "data-severity": node.severity,
          ...(dimmed ? { "data-dim": "" } : {}),
          ...(blastRole ? { "data-blast": blastRole } : {}),
        }}
        chip={<Icon name={KIND_ICON[node.kind]} size={13} />}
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
