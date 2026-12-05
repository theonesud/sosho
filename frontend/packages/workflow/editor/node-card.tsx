import type { PointerEvent as ReactPointerEvent } from "react";
import { NodeShell } from "../../../shell/canvas/node-shell";
import { Hint, Icon } from "../../../shell/ui/primitives";
import { TYPE_ICONS } from "../model/node-icons";
import { type Marks, portMarkId } from "../model/problems";
import type { WorkflowNode } from "../model/schema/workflow";
import { previewValue } from "../model/value-type";
import { nodeLabel } from "../model/workflow-ops";
import {
  type FrameActions,
  FrameControls,
  FrameMessage,
  frameColumns,
} from "../parts/frame-controls";
import { BODY_PAD, HEADER_HEIGHT, type NodeLayout, ROW_HEIGHT } from "../scene/layout";
import type { Row } from "../scene/rows";

export interface NodeCardProps {
  readonly node: WorkflowNode;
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
  readonly node: WorkflowNode;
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
  readonly node: WorkflowNode;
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
  const issues = marks.nodes.get(node.id);
  const framed = layout.frame?.expanded === true;
  return (
    <NodeShell
      path={layout.path}
      kind={node.type}
      label={nodeLabel(node)}
      rect={layout.rect}
      headerHeight={HEADER_HEIGHT}
      selected={selected}
      framed={framed}
      attrs={{
        "data-readonly": readOnly ? "" : undefined,
        "data-marked": issues ? "" : undefined,
      }}
      chip={<Icon name={TYPE_ICONS[node.type]} size={14} />}
      extras={
        <>
          {update !== null ? <span className="node-note">update available</span> : null}
          {actions && layout.frame ? (
            <FrameControls frame={layout.frame} actions={actions} />
          ) : null}
          {issues ? <MarkBadge messages={issues} label="Problem with this node" /> : null}
        </>
      }
      onSelect={onSelect}
    >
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
    </NodeShell>
  );
}
