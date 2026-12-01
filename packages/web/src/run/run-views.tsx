import { Button } from "@ui-sdk/react/button";
import { FieldDescription, FieldError, FieldLabel, Field as UiField } from "@ui-sdk/react/field";
import { useState } from "react";
import type { HumanAction, JsonObject, JsonValue, Node, PendingHuman } from "../api/schema";
import { isRecord } from "../api/schema";
import { nodeDisplayName } from "../display";
import { TextControl } from "../form/controls";
import { formatTimestamp } from "../format-time";
import { statusMeta } from "../meta";
import type { IconName } from "../ui/primitives";
import { Callout, Icon, JsonViewer } from "../ui/primitives";
import type { NodeStatus, NodeStep } from "./run-state";
import { parseRunInput } from "./run-state";

export interface RunNodeInfo {
  readonly status: NodeStatus | undefined;
  readonly step: NodeStep | null;
  readonly failure: string | null;
  readonly pending: PendingHuman | null;
  readonly input: JsonObject | null;
  readonly sent: boolean;
  readonly onReply: ReplyFn;
}

interface RunNodeBodyProps {
  readonly node: Node;
  readonly info: RunNodeInfo;
}

function Times({ step }: { readonly step: NodeStep | null }) {
  if (step === null) return null;
  return (
    <dl className="run-times mono muted">
      <dt>Start</dt>
      <dd>{formatTimestamp(step.startedAt)}</dd>
      <dt>End</dt>
      <dd>{formatTimestamp(step.completedAt)}</dd>
    </dl>
  );
}

function TriggerInput({ input }: { readonly input: JsonObject | null }) {
  return (
    <div className="stack-tight">
      {input === null ? null : <JsonViewer value={input} label="Run input" />}
      <p className="muted">
        The engine does not store node input. This is the run input sent from this browser.
      </p>
    </div>
  );
}

function OutputView({ node, output }: { readonly node: Node; readonly output: JsonValue }) {
  if (node.kind === "llm" && isRecord(output) && typeof output.text === "string") {
    const data = "data" in output ? output.data : undefined;
    return (
      <div className="stack-tight">
        <p className="muted">Output</p>
        <pre className="run-output mono">{output.text}</pre>
        {data !== undefined ? <JsonViewer value={data} label="Data" /> : null}
      </div>
    );
  }
  return <JsonViewer value={output} label={`${nodeDisplayName(node)} output`} />;
}

export function RunNodeBody({ node, info }: RunNodeBodyProps) {
  const { status, step, failure, pending, input, sent, onReply } = info;
  const error = failure ?? (status === "failed" ? "The node failed." : null);
  return (
    <div className="run-body stack-tight">
      <div className="run-head">
        {status ? (
          <NodeStatusBadge status={status} />
        ) : (
          <span className="muted">No status yet</span>
        )}
        <Times step={step} />
      </div>
      {pending ? (
        <HumanPanel key={pending.run_id} pending={pending} sent={sent} onReply={onReply} />
      ) : null}
      {node.kind === "trigger" ? <TriggerInput input={input} /> : null}
      {error !== null ? (
        <Callout tone="danger" title="Error">
          {error}
        </Callout>
      ) : null}
      {step?.output !== undefined ? <OutputView node={node} output={step.output} /> : null}
    </div>
  );
}

export const nodeStatusMeta = (status: NodeStatus): { label: string; icon: IconName } =>
  status === "skipped" ? { label: "Skipped", icon: "ring" } : statusMeta[status];

function NodeStatusBadge({ status }: { readonly status: NodeStatus }) {
  const meta = nodeStatusMeta(status);
  return (
    <span className="badge" data-status={status}>
      <span className="badge-swap" key={status}>
        <Icon name={meta.icon} size={12} className="badge-icon" />
        <span className="badge-label">{meta.label}</span>
      </span>
    </span>
  );
}

export type ReplyFn = (
  pending: PendingHuman,
  action: HumanAction,
  value?: JsonValue,
) => Promise<string | null>;

const LABELS: Readonly<Record<string, string>> = {
  approve: "Approve",
  reject: "Reject",
  input: "Provide input",
  edit: "Edit",
};
const NEEDS_VALUE: ReadonlySet<string> = new Set(["input", "edit"]);

const actionOf = (value: string): HumanAction | null =>
  value === "approve" || value === "reject" || value === "input" || value === "edit" ? value : null;

interface HumanPanelProps {
  readonly pending: PendingHuman;
  readonly sent: boolean;
  readonly onReply: ReplyFn;
}

interface ActionButtonsProps {
  readonly pending: PendingHuman;
  readonly choice: HumanAction | null;
  readonly locked: boolean;
  readonly onPick: (action: HumanAction) => void;
}

function ActionButtons({ pending, choice, locked, onPick }: ActionButtonsProps) {
  return (
    <div className="human-actions">
      {pending.actions.map((name) => {
        const action = actionOf(name);
        if (action === null) return null;
        return (
          <Button
            key={name}
            data-variant={action === "approve" ? "primary" : "secondary"}
            disabled={locked}
            aria-pressed={choice === action ? true : undefined}
            onClick={() => onPick(action)}
          >
            {LABELS[action]}
          </Button>
        );
      })}
    </div>
  );
}

interface ValueFormProps {
  readonly choice: HumanAction;
  readonly text: string;
  readonly locked: boolean;
  readonly onText: (text: string) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
}

function ValueForm({ choice, text, locked, onText, onSend, onCancel }: ValueFormProps) {
  return (
    <div className="stack-tight">
      <TextControl
        label={choice === "edit" ? "Edited value" : "Input value"}
        value={text}
        multiline
        disabled={locked}
        onChange={onText}
      />
      <div className="human-actions">
        <Button data-variant="primary" disabled={locked} onClick={onSend}>
          Send {choice === "edit" ? "edit" : "input"}
        </Button>
        <Button data-variant="ghost" disabled={locked} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function HumanPanel({ pending, sent, onReply }: HumanPanelProps) {
  const [choice, setChoice] = useState<HumanAction | null>(null);
  const [text, setText] = useState(pending.show ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = busy || sent;

  async function send(action: HumanAction, value?: JsonValue) {
    setBusy(true);
    setError(null);
    const failure = await onReply(pending, action, value);
    setError(failure);
    setBusy(false);
  }

  function pick(action: HumanAction) {
    if (!NEEDS_VALUE.has(action)) return void send(action);
    setChoice(action);
    setText(action === "edit" ? (pending.show ?? "") : "");
  }

  return (
    <div className="human-panel stack-tight" data-no-pan>
      <p className="human-prompt">{pending.prompt}</p>
      {pending.show ? <pre className="human-show mono">{pending.show}</pre> : null}
      {pending.rejected_replies.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: replies have no id, and the engine caps the list
        <p className="muted" data-tone="danger" key={index}>
          Reply not accepted: {item.reason}. You sent {JSON.stringify(item.reply)}.
        </p>
      ))}
      <ActionButtons pending={pending} choice={choice} locked={locked} onPick={pick} />
      {choice !== null ? (
        <ValueForm
          choice={choice}
          text={text}
          locked={locked}
          onText={setText}
          onSend={() => void send(choice, text)}
          onCancel={() => setChoice(null)}
        />
      ) : null}
      {sent ? <p className="muted">Reply sent. Waiting for the run to continue.</p> : null}
      {error !== null ? (
        <Callout tone="danger" title="Reply refused">
          {error}
        </Callout>
      ) : null}
    </div>
  );
}

export interface RunInputApi {
  readonly text: string;
  readonly onChange: (text: string) => void;
}

interface TriggerRunInputProps {
  readonly input: RunInputApi;
  readonly note: string;
  readonly disabled: boolean;
}

export function TriggerRunInput({ input, note, disabled }: TriggerRunInputProps) {
  const parsed = parseRunInput(input.text);
  return (
    <UiField {...(parsed.ok ? {} : { invalid: true })} data-no-pan>
      <FieldLabel>Test input</FieldLabel>
      <TextControl
        label="Test input JSON"
        value={input.text}
        multiline
        mono
        disabled={disabled}
        onChange={input.onChange}
      />
      <FieldDescription>{note}</FieldDescription>
      {parsed.ok ? null : <FieldError match>{parsed.message}</FieldError>}
    </UiField>
  );
}
