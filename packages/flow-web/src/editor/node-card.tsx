import type { PointerEvent as ReactPointerEvent } from "react";
import type { FlowNode, NodeType } from "../api/schema";
import { BODY_PAD, HEADER_HEIGHT, type NodeLayout, ROW_HEIGHT } from "../layout/layout";
import type { Row } from "../layout/rows";
import { previewValue } from "../model/value-type";
import { type Marks, portMarkId } from "../problems/marks";
import { nodeLabel } from "../state/workflow-ops";
import { Hint, Icon, type IconName } from "../ui/primitives";
import { type FrameActions, FrameControls, FrameMessage, frameColumns } from "./frame-controls";

const TYPE_ICONS: Readonly<Record<NodeType, IconName>> = {
  start: "bolt",
  end: "flag",
  agent: "bot",
  function: "code",
  human: "user",
  workflow: "nested",
};

export interface NodeCardProps {
  readonly node: FlowNode;
  readonly layout: NodeLayout;
  readonly selected: boolean;
  readonly marks: Marks;
  readonly update: number | null;
  readonly readOnly: boolean;
  readonly actions: FrameActions | null;
  readonly wired: ReadonlySet<string>;
  readonly onSelect: (additive: boolean) => void;
  readonly onToggle: (path: string) => void;
  readonly onWireStart: (path: string, event: ReactPointerEvent) => void;
}

function MarkBadge({
  messages,
  label,
}: {
  readonly messages: readonly string[];
  readonly label: string;
}) {
  return (
    <Hint
      side="top"
      render={<span className="mark" />}
      label={
        <span className="mark-text">
          {messages.map((message) => (
            <span key={message}>{message}</span>
          ))}
        </span>
      }
    >
      <span role="img" aria-label={label}>
        <Icon name="danger" size={14} />
      </span>
    </Hint>
  );
}

function InputRow({
  node,
  row,
  marks,
  wired,
}: {
  readonly node: FlowNode;
  readonly row: Row;
  readonly marks: Marks;
  readonly wired: boolean;
}) {
  const issues = marks.inputs.get(portMarkId(node.id, row.path));
  const fixed = node.fixed[row.path];
  return (
    <div className="port in" data-marked={issues ? "" : undefined} style={{ height: ROW_HEIGHT }}>
      <span
        className="dot"
        data-dot="in"
        data-node={node.id}
        data-port={row.path}
        data-filled={fixed !== undefined || wired ? "" : undefined}
      />
      <span className="port-name">{row.name}</span>
      <span className="port-type">{row.label}</span>
      {fixed === undefined ? null : <span className="port-value">{previewValue(fixed)}</span>}
      {issues ? <MarkBadge messages={issues} label={`Problem with input ${row.name}`} /> : null}
    </div>
  );
}

interface OutputRowProps {
  readonly wired: boolean;
  readonly node: FlowNode;
  readonly row: Row;
  readonly marks: Marks;
  readonly onToggle: (path: string) => void;
  readonly onWireStart: (path: string, event: ReactPointerEvent) => void;
}

function OutputRow({ node, row, marks, wired, onToggle, onWireStart }: OutputRowProps) {
  const issues = marks.outputs.get(portMarkId(node.id, row.path));
  return (
    <div
      className="port out"
      data-marked={issues ? "" : undefined}
      style={{ height: ROW_HEIGHT, paddingRight: row.depth * 12 }}
    >
      {issues ? <MarkBadge messages={issues} label={`Problem with output ${row.name}`} /> : null}
      {row.expandable && !row.forced ? (
        <button
          type="button"
          className="port-expand"
          data-open={row.expanded ? "" : undefined}
          aria-label={`${row.expanded ? "Collapse" : "Expand"} ${row.name}`}
          aria-expanded={row.expanded}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(row.path);
          }}
        >
          <Icon name="chevronRight" size={12} />
        </button>
      ) : null}
      <span className="port-type">{row.label}</span>
      <span className="port-name">{row.name}</span>
      <span
        className="dot"
        data-dot="out"
        data-node={node.id}
        data-port={row.path}
        data-filled={wired ? "" : undefined}
        onPointerDown={(event) => onWireStart(row.path, event)}
      />
    </div>
  );
}

export function NodeCard({
  node,
  layout,
  selected,
  marks,
  update,
  readOnly,
  actions,
  wired,
  onSelect,
  onToggle,
  onWireStart,
}: NodeCardProps) {
  const { rect } = layout;
  const issues = marks.nodes.get(node.id);
  const framed = layout.frame?.expanded === true;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the title button is the keyboard path
    // biome-ignore lint/a11y/useSemanticElements: the card holds interactive ports
    <div
      className="node"
      role="group"
      data-frame={framed ? "" : undefined}
      data-readonly={readOnly ? "" : undefined}
      data-path={layout.path}
      aria-label={nodeLabel(node)}
      data-node-card=""
      data-type={node.type}
      data-selected={selected ? "" : undefined}
      data-marked={issues ? "" : undefined}
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.width,
        height: rect.height,
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(event.shiftKey);
      }}
    >
      <div className="node-head" style={{ height: HEADER_HEIGHT }}>
        <span className="node-chip" data-type={node.type}>
          <Icon name={TYPE_ICONS[node.type]} size={14} />
        </span>
        <button
          type="button"
          className="node-title"
          onClick={(event) => {
            event.stopPropagation();
            onSelect(event.shiftKey);
          }}
        >
          {nodeLabel(node)}
        </button>
        {update !== null ? <span className="node-note">update available</span> : null}
        {actions && layout.frame ? <FrameControls frame={layout.frame} actions={actions} /> : null}
        {issues ? <MarkBadge messages={issues} label="Problem with this node" /> : null}
      </div>
      <div
        className="node-body"
        data-frame={framed ? "" : undefined}
        style={{
          padding: `${BODY_PAD}px 0`,
          ...(framed && layout.frame ? frameColumns(layout.frame) : {}),
        }}
      >
        <div className="ports ins">
          {layout.inputs.map((row) => (
            <InputRow
              key={row.path}
              node={node}
              row={row}
              marks={marks}
              wired={wired.has(`in:${node.id}:${row.path}`)}
            />
          ))}
        </div>
        {framed && layout.frame ? <FrameMessage frame={layout.frame} /> : null}
        <div className="ports outs">
          {layout.outputs.map((row) => (
            <OutputRow
              key={row.path}
              node={node}
              row={row}
              marks={marks}
              wired={wired.has(`out:${node.id}:${row.path}`)}
              onToggle={onToggle}
              onWireStart={onWireStart}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
