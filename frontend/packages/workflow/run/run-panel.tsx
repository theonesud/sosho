import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { Callout } from "../../../shell/ui/callout";
import { Icon, IconTip } from "../../../shell/ui/primitives";
import { Section } from "../editor/panel/sections";
import { TYPE_ICONS } from "../model/node-icons";
import type { JsonValue } from "../model/schema/json";
import type { HumanRequest, NodeRun } from "../model/schema/run";
import type { WorkflowNode } from "../model/schema/workflow";
import { nodeLabel } from "../model/workflow-ops";
import type { Attempt, NodeStatus } from "../parts/run-state";
import { formatCost, formatDuration, STATUS_LABELS, valueText } from "../parts/values";
import { HumanForm } from "./human-form";

const TYPE_LABELS: Record<WorkflowNode["type"], string> = {
  start: "Start",
  end: "End",
  agent: "Agent",
  function: "Function",
  human: "Human",
  workflow: "Workflow",
};

const ERROR_TITLES: Readonly<Partial<Record<NodeStatus, string>>> = {
  failed: "This node failed.",
  stopped: "This node was stopped.",
  not_run: "This node did not run.",
};

export interface RerunNotice {
  readonly message: string;
  readonly inputs: readonly string[];
}

interface Props {
  readonly node: WorkflowNode;
  readonly status: NodeStatus;
  readonly attempts: readonly Attempt[];
  readonly history: readonly NodeRun[];
  readonly request: HumanRequest | undefined;
  readonly now: number;
  readonly notice: RerunNotice | null;
  readonly canRerun: boolean;
  readonly onRerun: () => void;
  readonly onAnswered: () => void;
  readonly onClose: () => void;
}

function CopyValue({ label, text }: { readonly label: string; readonly text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconTip
      icon={copied ? "tick" : "copy"}
      label={copied ? `Copied ${label}` : `Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
    />
  );
}

function isProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.startsWith("{") || trimmed.startsWith("[")) return false;
  return trimmed.length > 120 || trimmed.includes("\n");
}

function Values({
  title,
  values,
}: {
  readonly title: string;
  readonly values: Readonly<Record<string, JsonValue>>;
}) {
  const names = Object.keys(values);
  if (names.length === 0) return null;
  return (
    <Section title={title}>
      {names.map((name) => {
        const text = valueText(values[name] ?? null);
        return (
          <div className="field" key={name}>
            <div className="field-head">
              <span className="field-label">{name}</span>
              <CopyValue label={name} text={text} />
            </div>
            <pre className={isProse(text) ? "value-pre prose" : "value-pre"}>{text}</pre>
          </div>
        );
      })}
    </Section>
  );
}

function AttemptList({
  attempts,
  picked,
  history,
  now,
  onPick,
}: {
  readonly attempts: readonly Attempt[];
  readonly picked: number;
  readonly history: readonly NodeRun[];
  readonly now: number;
  readonly onPick: (attempt: number) => void;
}) {
  return (
    <ul className="attempts" aria-label="Attempts">
      {attempts.map((item) => {
        const cost = formatCost(history.find((run) => run.attempt === item.attempt)?.usage?.cost);
        return (
          <li key={item.attempt}>
            <button
              type="button"
              className="attempt"
              data-picked={item.attempt === picked ? "" : undefined}
              onClick={() => onPick(item.attempt)}
            >
              <span className="status-dot" data-status={item.status} />
              <span>Attempt {item.attempt}</span>
              <span className="muted">{STATUS_LABELS[item.status]}</span>
              <span className="attempt-meta">
                <span>{formatDuration(item.startedAt, item.finishedAt, now)}</span>
                {cost ? <span>{cost}</span> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function AttemptView({
  attempt,
  run,
  node,
}: {
  readonly attempt: Attempt;
  readonly run: NodeRun | undefined;
  readonly node: WorkflowNode;
}) {
  const duplicateAnswer =
    attempt.steps.length === 0 &&
    attempt.text.trim() !== "" &&
    attempt.text === String(attempt.outputs.answer ?? "");
  const showAgent =
    node.type === "agent" && (attempt.steps.length > 0 || (attempt.text && !duplicateAnswer));
  return (
    <>
      {attempt.error ? (
        <Callout tone="danger" title={ERROR_TITLES[attempt.status] ?? "This node has an error."}>
          {attempt.error}
        </Callout>
      ) : null}
      {showAgent ? (
        <Section
          title="Agent"
          action={attempt.text ? <CopyValue label="agent output" text={attempt.text} /> : undefined}
        >
          {attempt.steps.map((line, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: step lines repeat
            <span className="step-line" key={at}>
              {line}
            </span>
          ))}
          {attempt.text ? (
            <pre className={isProse(attempt.text) ? "value-pre prose" : "value-pre"}>
              {attempt.text}
            </pre>
          ) : null}
        </Section>
      ) : null}
      <Values title="Inputs" values={run?.inputs ?? {}} />
      <Values title="Outputs" values={attempt.outputs} />
    </>
  );
}

export function RunPanel(props: Props) {
  const { node, status, attempts, history, request, now, notice, canRerun } = props;
  const latest = attempts.at(-1);
  const [pickedRaw, setPicked] = useState<number | null>(null);
  const picked = attempts.find((item) => item.attempt === pickedRaw) ?? latest;
  return (
    <FloatingPanel
      label="Node run"
      nodeType={node.type}
      onClose={props.onClose}
      badge={
        <>
          <span className="panel-type-badge">
            <Icon name={TYPE_ICONS[node.type]} size={14} />
            <span>{TYPE_LABELS[node.type]}</span>
          </span>
          <span className="panel-status-pill">
            <span className="status-dot" data-status={status} />
            <span>{STATUS_LABELS[status]}</span>
          </span>
        </>
      }
      title={<span className="panel-title-text">{nodeLabel(node)}</span>}
    >
      {request ? (
        <Section title="Waiting for an answer">
          <HumanForm key={request.id} request={request} onDone={props.onAnswered} />
        </Section>
      ) : null}
      {notice ? (
        <Callout tone="warning" title={notice.message}>
          {notice.inputs.join(" ")}
        </Callout>
      ) : null}
      {picked ? (
        <AttemptView
          attempt={picked}
          node={node}
          run={history.find((run) => run.attempt === picked.attempt)}
        />
      ) : (
        <p className="muted">This node has not run yet.</p>
      )}
      {attempts.length > 0 ? (
        <Section title="Attempts">
          <AttemptList
            attempts={attempts}
            picked={picked?.attempt ?? 0}
            history={history}
            now={now}
            onPick={setPicked}
          />
        </Section>
      ) : null}
      {canRerun ? (
        <div className="panel-section">
          <Button
            data-variant="secondary"
            className="rerun-btn"
            disabled={status === "running"}
            onClick={props.onRerun}
          >
            <Icon name="refresh" size={14} />
            Rerun this node
          </Button>
        </div>
      ) : null}
    </FloatingPanel>
  );
}
