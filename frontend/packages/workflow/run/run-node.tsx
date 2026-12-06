import { Button } from "@ui-sdk/react/button";
import { NodeShell } from "../../../shell/canvas/node-shell";
import { Hint, Icon, IconTip } from "../../../shell/ui/primitives";
import { TYPE_ICONS } from "../model/node-icons";
import type { JsonValue } from "../model/schema/json";
import type { Usage } from "../model/schema/run";
import type { WorkflowNode } from "../model/schema/workflow";
import { previewValue } from "../model/value-type";
import { nodeLabel } from "../model/workflow-ops";
import { type FrameActions, FrameControls, FrameMessage } from "../parts/frame-controls";
import type { Attempt, NodeStatus } from "../parts/run-state";
import { formatCost, formatDuration, STATUS_LABELS, valueText } from "../parts/values";
import { BODY_PAD, HEADER_HEIGHT, type NodeLayout, PILL_GAP, STRIP_PAD } from "../scene/layout";
import { expandKey, LIVE_HEIGHT, leadBlock } from "./shape";
import { ValueBlock } from "./value-block";

export interface RunNodeProps {
  readonly node: WorkflowNode;
  readonly layout: NodeLayout;
  readonly status: NodeStatus;
  readonly attempt: Attempt | undefined;
  readonly usage: Usage | null;
  readonly now: number;
  readonly selected: boolean;
  readonly expanded: ReadonlySet<string>;
  readonly canRerun: boolean;
  readonly runId: string | null;
  readonly actions: FrameActions | null;
  readonly wired: ReadonlySet<string>;
  readonly inputValue: (port: string) => JsonValue | undefined;
  readonly onSelect: () => void;
  readonly onToggle: (key: string) => void;
  readonly onRerun: () => void;
}

function Live({ attempt }: { readonly attempt: Attempt }) {
  const steps = attempt.steps.slice(-2);
  return (
    <div className="live" style={{ height: LIVE_HEIGHT }} data-no-pan="">
      <div className="live-steps">
        {steps.length === 0 ? <span className="muted">Working</span> : null}
        {steps.map((line, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: step lines repeat
          <span key={`${attempt.steps.length - steps.length + at}`} className="live-step">
            {line}
          </span>
        ))}
      </div>
      <div className="live-text">
        <div>{attempt.text}</div>
      </div>
    </div>
  );
}

function Lead(props: RunNodeProps) {
  const { node, attempt, expanded, onToggle, onSelect } = props;
  const block = leadBlock(node, attempt);
  if (block === null || attempt === undefined) return null;
  if (block.kind === "live") return <Live attempt={attempt} />;
  if (block.kind === "ask") {
    return (
      <div className="ask" data-no-pan="">
        <span>Waiting for an answer</span>
        <Button
          data-variant="primary"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onSelect();
          }}
        >
          Answer
        </Button>
      </div>
    );
  }
  const key = expandKey(node.id, "error");
  return (
    <ValueBlock
      text={block.text}
      tone="danger"
      label={`Error of ${nodeLabel(node)}`}
      expanded={expanded.has(key)}
      onToggle={() => onToggle(key)}
    />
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

function OutBlocks(props: RunNodeProps) {
  const { node, layout, attempt, expanded, onToggle } = props;
  if (layout.frame?.expanded || attempt?.status !== "done") return null;
  return layout.outputs.map((row) => {
    const value = row.depth === 0 ? attempt.outputs[row.path] : undefined;
    if (value === undefined) return null;
    const key = expandKey(node.id, row.path);
    return (
      <div className="out-group" key={row.path}>
        <ValueBlock
          text={valueText(value)}
          label={`Value of ${row.name}`}
          expanded={expanded.has(key)}
          onToggle={() => onToggle(key)}
        />
      </div>
    );
  });
}

export function RunNode(props: RunNodeProps) {
  const { node, layout, status, selected, onSelect } = props;
  const framed = layout.frame?.expanded === true;
  const hasLead = leadBlock(node, props.attempt) !== null;
  const hasOutputs =
    !framed &&
    props.attempt?.status === "done" &&
    layout.outputs.some((row) => row.depth === 0 && props.attempt?.outputs[row.path] !== undefined);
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
      chip={<Icon name={TYPE_ICONS[node.type]} size={14} />}
      top={<InStrip {...props} />}
      extras={<HeaderExtras {...props} />}
      onSelect={() => onSelect()}
    >
      {framed ? (
        <div className="frame-body" style={hasLead ? { paddingTop: BODY_PAD } : undefined}>
          <div className="frame-lead">
            <Lead {...props} />
          </div>
          {layout.frame ? <FrameMessage frame={layout.frame} /> : null}
        </div>
      ) : hasLead || hasOutputs ? (
        <div className="run-body" style={{ padding: `${BODY_PAD}px 0` }}>
          <Lead {...props} />
          <OutBlocks {...props} />
        </div>
      ) : null}
      <OutStrip {...props} />
    </NodeShell>
  );
}
