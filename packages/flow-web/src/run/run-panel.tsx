import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import type { JsonValue } from "../api/json";
import type { HumanRequest, NodeRun } from "../api/run-schema";
import type { FlowNode } from "../api/schema";
import { Section } from "../editor/panel/sections";
import { nodeLabel } from "../state/workflow-ops";
import { Callout } from "../ui/callout";
import { IconTip } from "../ui/primitives";
import { HumanForm } from "./human-form";
import { STATUS_LABELS } from "./run-node";
import type { Attempt, NodeStatus } from "./run-state";
import { formatCost, formatDuration, valueText } from "./values";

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
  readonly node: FlowNode;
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
      {names.map((name) => (
        <div className="field" key={name}>
          <span className="field-label">{name}</span>
          <pre className="value-pre">{valueText(values[name] ?? null)}</pre>
        </div>
      ))}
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
              <span className="muted">{formatDuration(item.startedAt, item.finishedAt, now)}</span>
              {cost ? <span className="muted">{cost}</span> : null}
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
  readonly node: FlowNode;
}) {
  return (
    <>
      {attempt.error ? (
        <Callout tone="danger" title={ERROR_TITLES[attempt.status] ?? "This node has an error."}>
          {attempt.error}
        </Callout>
      ) : null}
      {node.type === "agent" && (attempt.steps.length > 0 || attempt.text) ? (
        <Section title="Agent">
          {attempt.steps.map((line, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: step lines repeat
            <span className="step-line" key={at}>
              {line}
            </span>
          ))}
          {attempt.text ? <pre className="value-pre">{attempt.text}</pre> : null}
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
    <aside className="panel float" aria-label="Node run">
      <header className="panel-head">
        <div className="panel-title">
          <strong>{nodeLabel(node)}</strong>
          <span className="muted">
            <span className="status-dot" data-status={status} /> {STATUS_LABELS[status]}
          </span>
        </div>
        <div className="panel-actions">
          <IconTip icon="x" label="Close panel" onClick={props.onClose} />
        </div>
      </header>
      <div className="panel-body">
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
          <Button data-variant="ghost" disabled={status === "running"} onClick={props.onRerun}>
            Rerun this node
          </Button>
        ) : null}
      </div>
    </aside>
  );
}
