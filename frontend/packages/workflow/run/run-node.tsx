import { NodeShell } from "../../../shell/canvas/node-shell";
import { Hint, Icon, IconTip } from "../../../shell/ui/primitives";
import { KINDS } from "../model/kinds";
import type { JsonValue } from "../model/schema/json";
import type { Usage } from "../model/schema/run";
import type { WorkflowNode } from "../model/schema/workflow";
import { previewValue } from "../model/value-type";
import { nodeLabel } from "../model/workflow-ops";
import type { Attempt, NodeStatus } from "../parts/run-state";
import { formatCost, formatDuration, STATUS_LABELS } from "../parts/values";
import { BODY_PAD, HEADER_HEIGHT, type NodeLayout, PILL_GAP, STRIP_PAD } from "../scene/layout";
import { type FrameActions, FrameControls, FrameMessage } from "../view/frame-controls";
import { LINE_ROW, nodeLine } from "./shape";

export interface RunNodeProps {
  readonly node: WorkflowNode;
  readonly layout: NodeLayout;
  readonly status: NodeStatus;
  readonly attempt: Attempt | undefined;
  readonly usage: Usage | null;
  readonly now: number;
  readonly selected: boolean;
  readonly canRerun: boolean;
  readonly runId: string | null;
  readonly actions: FrameActions | null;
  readonly wired: ReadonlySet<string>;
  readonly inputValue: (port: string) => JsonValue | undefined;
  readonly onSelect: () => void;
  readonly onRerun: () => void;
}

function Line({ node, attempt }: Pick<RunNodeProps, "node" | "attempt">) {
  const line = nodeLine(node, attempt);
  return (
    <span
      className="node-line"
      data-tone={line.tone ?? undefined}
      style={{ lineHeight: `${LINE_ROW}px`, height: LINE_ROW }}
      title={line.text === "" ? undefined : line.text}
    >
      {line.text}
    </span>
  );
}

function HeaderExtras(props: RunNodeProps) {
  const { status, attempt, usage, now, canRerun, onRerun } = props;
  const time = attempt ? formatDuration(attempt.startedAt, attempt.finishedAt, now) : null;
  const cost = formatCost(usage?.cost);
  return (
    <>
      <Hint
        side="top"
        label={STATUS_LABELS[status]}
        render={
          <span
            className="status-wrap"
            role="note"
            aria-label={`Status: ${STATUS_LABELS[status]}`}
          />
        }
      >
        <span
          className="status-dot"
          data-status={status}
          role="img"
          aria-label={`Status: ${STATUS_LABELS[status]}`}
        />
      </Hint>
      {time ? <span className="node-time">{time}</span> : null}
      {cost ? <span className="node-cost">{cost}</span> : null}
      {props.actions && props.layout.frame ? (
        <FrameControls frame={props.layout.frame} actions={props.actions} />
      ) : null}
      {canRerun ? (
        <span onPointerDown={(event) => event.stopPropagation()}>
          <IconTip
            icon="refresh"
            label="Rerun this node"
            side="top"
            disabled={status === "running"}
            onClick={onRerun}
          />
        </span>
      ) : null}
    </>
  );
}

function InStrip(props: RunNodeProps) {
  const { node, layout, wired, inputValue } = props;
  if (layout.inputs.length === 0) return null;
  return (
    <div
      className="port-strip ins"
      style={{ gap: PILL_GAP, padding: `0 ${STRIP_PAD}px`, height: layout.inHeight }}
    >
      {layout.inputs.map((row, index) => {
        const value = inputValue(row.path);
        const slot = layout.inputSlots[index];
        return (
          <Hint
            key={row.path}
            side="top"
            label={
              <span className="mark-text">
                <span>
                  {row.name} ({row.label})
                </span>
                {value === undefined ? null : <span>Value: {previewValue(value)}</span>}
              </span>
            }
            render={
              <div
                className="port-pill in"
                role="note"
                aria-label={`${row.name} (${row.label})`}
                style={slot ? { width: slot.width } : undefined}
              />
            }
          >
            <span
              className="dot"
              data-dot="in"
              data-node={node.id}
              data-port={row.path}
              data-filled={
                wired.has(`in:${node.id}:${row.path}`) || value !== undefined ? "" : undefined
              }
            />
            <span className="port-name">{row.name}</span>
          </Hint>
        );
      })}
    </div>
  );
}

function OutStrip(props: RunNodeProps) {
  const { node, layout, wired } = props;
  if (layout.outputs.length === 0) return null;
  return (
    <div
      className="port-strip outs"
      style={{ gap: PILL_GAP, padding: `0 ${STRIP_PAD}px`, height: layout.outHeight }}
    >
      {layout.outputs.map((row, index) => {
        const slot = layout.outputSlots[index];
        return (
          <Hint
            key={row.path}
            side="bottom"
            label={`${row.name} (${row.label})`}
            render={
              <div
                className="port-pill out"
                role="note"
                aria-label={`${row.name} (${row.label})`}
                style={slot ? { width: slot.width } : undefined}
              />
            }
          >
            <span className="port-name">{row.name}</span>
            <span
              className="dot"
              data-dot="out"
              data-node={node.id}
              data-port={row.path}
              data-filled={wired.has(`out:${node.id}:${row.path}`) ? "" : undefined}
            />
          </Hint>
        );
      })}
    </div>
  );
}

export function RunNode(props: RunNodeProps) {
  const { node, layout, status, selected, onSelect } = props;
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
      className="run-node"
      attrs={{ "data-run": props.runId ?? undefined, "data-status": status }}
      chip={<Icon name={KINDS[node.type].icon} size={14} />}
      top={<InStrip {...props} />}
      extras={<HeaderExtras {...props} />}
      onSelect={() => onSelect()}
    >
      {framed ? (
        <div className="frame-body">
          <div className="frame-lead">
            <Line node={node} attempt={props.attempt} />
          </div>
          {layout.frame ? <FrameMessage frame={layout.frame} /> : null}
        </div>
      ) : (
        <div className="run-body" style={{ padding: `${BODY_PAD}px 0` }}>
          <Line node={node} attempt={props.attempt} />
        </div>
      )}
      <OutStrip {...props} />
    </NodeShell>
  );
}
