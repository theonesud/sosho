import { memo, type PointerEvent as ReactPointerEvent } from "react";
import { NodeShell } from "../../../shell/canvas/node-shell";
import type { SelectMode } from "../../../shell/canvas/select-mode";
import { Hint, Icon } from "../../../shell/ui/primitives";
import { KINDS } from "../model/kinds";
import { type Marks, nodeMarkId, portMarkId } from "../model/problems";
import type { ValueSource, WorkflowNode } from "../model/schema/workflow";
import { previewValue } from "../model/value-type";
import { nodeLabel } from "../model/workflow-ops";
import {
  HEADER_HEIGHT,
  type NodeLayout,
  PILL_GAP,
  type PortSlot,
  STRIP_PAD,
} from "../scene/layout";
import type { Row } from "../scene/rows";
import { type FrameActions, FrameControls, FrameMessage } from "./frame-controls";
import { inputState } from "./input-state";
import { portStateLabel } from "./port-state";

export interface NodeCardProps {
  readonly node: WorkflowNode;
  readonly layout: NodeLayout;
  readonly selected: boolean;
  readonly marks: Marks;
  readonly update: number | null;
  readonly readOnly: boolean;
  readonly actions: FrameActions | null;
  readonly sources: Readonly<Record<string, ValueSource>> | undefined;
  readonly wired: ReadonlySet<string>;
  readonly onSelect: (mode: SelectMode) => void;
  readonly onToggle: (path: string) => void;
  readonly onWireStart: (path: string, event: ReactPointerEvent) => void;
}

function MarkBadge({
  messages,
  label,
  soft,
}: {
  readonly messages: readonly string[];
  readonly label: string;
  readonly soft: boolean;
}) {
  return (
    <Hint
      side="top"
      render={<span className="mark" data-tone={soft ? "missing" : undefined} />}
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

function InputPill({
  node,
  row,
  slot,
  marks,
  wired,
  source,
}: {
  readonly node: WorkflowNode;
  readonly row: Row;
  readonly slot: PortSlot | undefined;
  readonly marks: Marks;
  readonly wired: boolean;
  readonly source: ValueSource | undefined;
}) {
  const markId = portMarkId(node.id, row.path);
  const issues = marks.inputs.get(markId);
  const fixed = node.fixed[row.path];
  const state = inputState({ source, wired, typed: fixed !== undefined });
  const tip = (
    <span className="mark-text">
      <span>
        {row.name} ({row.label})
      </span>
      {state === undefined ? null : <span>{portStateLabel(state)}</span>}
      {fixed === undefined ? null : <span>Value: {previewValue(fixed)}</span>}
      {issues?.map((message) => (
        <span key={message}>{message}</span>
      ))}
    </span>
  );
  return (
    <Hint
      side="top"
      label={tip}
      render={
        <div
          className="port-pill in"
          role="note"
          aria-label={`${row.name} (${row.label})`}
          data-marked={issues ? "" : undefined}
          data-tone={issues && marks.soft.has(markId) ? "missing" : undefined}
          style={slot ? { width: slot.width } : undefined}
        />
      }
    >
      <span
        className="dot"
        data-dot="in"
        data-node={node.id}
        data-port={row.path}
        data-state={state}
      />
      <span className="port-name">{row.name}</span>
    </Hint>
  );
}

interface OutputPillProps {
  readonly wired: boolean;
  readonly node: WorkflowNode;
  readonly row: Row;
  readonly slot: PortSlot | undefined;
  readonly marks: Marks;
  readonly onToggle: (path: string) => void;
  readonly onWireStart: (path: string, event: ReactPointerEvent) => void;
}

function OutputPill({ node, row, slot, marks, wired, onToggle, onWireStart }: OutputPillProps) {
  const issues = marks.outputs.get(portMarkId(node.id, row.path));
  const tip = (
    <span className="mark-text">
      <span>
        {row.name} ({row.label})
      </span>
      {issues?.map((message) => (
        <span key={message}>{message}</span>
      ))}
    </span>
  );
  return (
    <Hint
      side="bottom"
      label={tip}
      render={
        <div
          className="port-pill out"
          role="note"
          aria-label={`${row.name} (${row.label})`}
          data-marked={issues ? "" : undefined}
          style={slot ? { width: slot.width } : undefined}
        />
      }
    >
      <span className="port-name">{row.name}</span>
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
      <span
        className="dot"
        data-dot="out"
        data-node={node.id}
        data-port={row.path}
        data-filled={wired ? "" : undefined}
        onPointerDown={(event) => onWireStart(row.path, event)}
      />
    </Hint>
  );
}

export const NodeCard = memo(function NodeCard({
  node,
  layout,
  selected,
  marks,
  update,
  readOnly,
  actions,
  wired,
  sources,
  onSelect,
  onToggle,
  onWireStart,
}: NodeCardProps) {
  const issues = marks.nodes.get(node.id);
  const soft = marks.soft.has(nodeMarkId(node.id));
  const framed = layout.frame?.expanded === true;
  const stripStyle = { gap: PILL_GAP, padding: `0 ${STRIP_PAD}px` };
  const topStrip =
    layout.inputs.length === 0 ? undefined : (
      <div className="port-strip ins" style={{ ...stripStyle, height: layout.inHeight }}>
        {layout.inputs.map((row, index) => (
          <InputPill
            key={row.path}
            node={node}
            row={row}
            slot={layout.inputSlots[index]}
            marks={marks}
            wired={wired.has(`in:${node.id}:${row.path}`)}
            source={sources?.[row.path]}
          />
        ))}
      </div>
    );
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
        "data-drop": KINDS[node.type].open && !readOnly ? "" : undefined,
        "data-marked": issues ? "" : undefined,
        "data-tone": issues && soft ? "missing" : undefined,
      }}
      chip={<Icon name={KINDS[node.type].icon} size={14} />}
      top={topStrip}
      extras={
        <>
          {update !== null ? <span className="node-note">update available</span> : null}
          {actions && layout.frame ? (
            <FrameControls frame={layout.frame} actions={actions} />
          ) : null}
          {issues ? (
            <MarkBadge
              messages={issues}
              label={soft ? "This node needs input" : "Problem with this node"}
              soft={soft}
            />
          ) : null}
        </>
      }
      onSelect={onSelect}
    >
      {framed ? (
        <div className="frame-body">
          {layout.frame ? <FrameMessage frame={layout.frame} /> : null}
        </div>
      ) : null}
      {layout.outputs.length === 0 ? null : (
        <div className="port-strip outs" style={{ ...stripStyle, height: layout.outHeight }}>
          {layout.outputs.map((row, index) => (
            <OutputPill
              key={row.path}
              node={node}
              row={row}
              slot={layout.outputSlots[index]}
              marks={marks}
              wired={wired.has(`out:${node.id}:${row.path}`)}
              onToggle={onToggle}
              onWireStart={onWireStart}
            />
          ))}
        </div>
      )}
    </NodeShell>
  );
});
