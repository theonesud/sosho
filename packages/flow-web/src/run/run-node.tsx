import { Button } from "@ui-sdk/react/button";
import type { JsonValue } from "../api/json";
import type { Usage } from "../api/run-schema";
import type { FlowNode, NodeType } from "../api/schema";
import {
  type FrameActions,
  FrameControls,
  FrameMessage,
  frameColumns,
} from "../editor/frame-controls";
import { BODY_PAD, HEADER_HEIGHT, type NodeLayout, ROW_HEIGHT } from "../layout/layout";
import { previewValue } from "../model/value-type";
import { nodeLabel } from "../state/workflow-ops";
import { Icon, type IconName, IconTip, Tip } from "../ui/icons";
import type { Attempt, NodeStatus } from "./run-state";
import { expandKey, LIVE_HEIGHT, leadBlock } from "./shape";
import { ValueBlock } from "./value-block";
import { formatCost, formatDuration, valueText } from "./values";

const TYPE_ICONS: Readonly<Record<NodeType, IconName>> = {
  start: "bolt",
  end: "flag",
  agent: "bot",
  function: "code",
  human: "user",
  workflow: "nested",
};

export const STATUS_LABELS: Readonly<Record<NodeStatus, string>> = {
  waiting: "Waiting",
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  not_run: "Not run",
};

export interface RunNodeProps {
  readonly node: FlowNode;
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

function Header(props: RunNodeProps) {
  const { node, status, attempt, usage, now, canRerun, onSelect, onRerun } = props;
  const time = attempt ? formatDuration(attempt.startedAt, attempt.finishedAt, now) : null;
  const cost = formatCost(usage?.cost);
  return (
    <div className="node-head" style={{ height: HEADER_HEIGHT }}>
      <span className="node-chip" data-type={node.type}>
        <Icon name={TYPE_ICONS[node.type]} size={14} />
      </span>
      <button
        type="button"
        className="node-title"
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
      >
        {nodeLabel(node)}
      </button>
      <Tip
        side="top"
        label={STATUS_LABELS[status]}
        name={`Status: ${STATUS_LABELS[status]}`}
        className="status-wrap"
      >
        <span
          className="status-dot"
          data-status={status}
          role="img"
          aria-label={`Status: ${STATUS_LABELS[status]}`}
        />
      </Tip>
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
    </div>
  );
}

function InRows(props: RunNodeProps) {
  const { node, layout, wired, inputValue } = props;
  return layout.inputs.map((row) => {
    const value = inputValue(row.path);
    return (
      <div className="port in" key={row.path} style={{ height: ROW_HEIGHT }}>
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
        <span className="port-type">{row.label}</span>
        {value === undefined ? null : <span className="port-value">{previewValue(value)}</span>}
      </div>
    );
  });
}

function OutRows(props: RunNodeProps) {
  const { node, layout, attempt, expanded, wired, onToggle } = props;
  const framed = layout.frame?.expanded === true;
  return layout.outputs.map((row) => {
    const value = row.depth === 0 ? attempt?.outputs[row.path] : undefined;
    const key = expandKey(node.id, row.path);
    const shown = !framed && attempt?.status === "done" && value !== undefined;
    return (
      <div className="out-group" key={row.path}>
        <div className="port out" style={{ height: ROW_HEIGHT, paddingRight: row.depth * 12 }}>
          <span className="port-type">{row.label}</span>
          <span className="port-name">{row.name}</span>
          <span
            className="dot"
            data-dot="out"
            data-node={node.id}
            data-port={row.path}
            data-filled={wired.has(`out:${node.id}:${row.path}`) ? "" : undefined}
          />
        </div>
        {shown ? (
          <ValueBlock
            text={valueText(value)}
            label={`Value of ${row.name}`}
            expanded={expanded.has(key)}
            onToggle={() => onToggle(key)}
          />
        ) : null}
      </div>
    );
  });
}

export function RunNode(props: RunNodeProps) {
  const { node, layout, status, selected, onSelect } = props;
  const { rect } = layout;
  const framed = layout.frame?.expanded === true;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the title button is the keyboard path
    // biome-ignore lint/a11y/useSemanticElements: the card holds interactive parts
    <div
      className="node run-node"
      data-frame={framed ? "" : undefined}
      data-path={layout.path}
      data-run={props.runId ?? undefined}
      role="group"
      aria-label={nodeLabel(node)}
      data-node-card=""
      data-type={node.type}
      data-status={status}
      data-selected={selected ? "" : undefined}
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.width,
        height: rect.height,
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      <Header {...props} />
      {framed ? (
        <div
          className="node-body stacked"
          data-frame=""
          style={{
            padding: `${BODY_PAD}px 0`,
            ...(layout.frame ? frameColumns(layout.frame) : {}),
          }}
        >
          <div className="frame-lead">
            <Lead {...props} />
          </div>
          <div className="ports ins">
            <InRows {...props} />
          </div>
          {layout.frame ? <FrameMessage frame={layout.frame} /> : null}
          <div className="ports outs">
            <OutRows {...props} />
          </div>
        </div>
      ) : (
        <div className="node-body stacked" style={{ padding: `${BODY_PAD}px 0` }}>
          <Lead {...props} />
          <InRows {...props} />
          <OutRows {...props} />
        </div>
      )}
    </div>
  );
}
