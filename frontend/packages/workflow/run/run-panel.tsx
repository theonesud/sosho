import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { Icon } from "../../../shell/ui/primitives";
import type { JsonValue } from "../model/schema/json";
import type { HumanRequest, NodeRun } from "../model/schema/run";
import type { WorkflowNode } from "../model/schema/workflow";
import { nodeLabel } from "../model/workflow-ops";
import type { Attempt, NodeStatus } from "../parts/run-state";
import { formatCost, formatDuration, STATUS_LABELS } from "../parts/values";
import { PanelShell } from "../view/panel-shell";
import { Section } from "../view/section";
import { HumanForm } from "./human-form";
import { NodeRecord } from "./run-record";

interface Props {
  readonly node: WorkflowNode;
  readonly status: NodeStatus;
  readonly attempts: readonly Attempt[];
  readonly history: readonly NodeRun[];
  readonly request: HumanRequest | undefined;
  readonly now: number;
  readonly stopCode: string | null;
  readonly runInputs: Readonly<Record<string, JsonValue>>;
  readonly runOutputs: Readonly<Record<string, JsonValue>>;
  readonly onOpenRun: (workflowId: string, runId: string) => void;
  readonly canRerun: boolean;
  readonly onRerun: () => void;
  readonly onAnswered: () => void;
  readonly onClose: () => void;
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

export function RunPanel(props: Props) {
  const { node, status, attempts, history, request, now, canRerun } = props;
  const latest = attempts.at(-1);
  const [pickedRaw, setPicked] = useState<number | null>(null);
  const picked = attempts.find((item) => item.attempt === pickedRaw) ?? latest;
  return (
    <PanelShell
      mode="run"
      type={node.type}
      onClose={props.onClose}
      status={
        <span className="panel-status-pill">
          <span className="status-dot" data-status={status} />
          <span>{STATUS_LABELS[status]}</span>
        </span>
      }
      title={<span className="panel-title-text">{nodeLabel(node)}</span>}
    >
      {request ? (
        <Section title="Waiting for an answer">
          <HumanForm key={request.id} request={request} onDone={props.onAnswered} />
        </Section>
      ) : null}
      {picked ? (
        <NodeRecord
          attempt={picked}
          node={node}
          run={history.find((run) => run.attempt === picked.attempt)}
          now={now}
          stopCode={props.stopCode}
          waiting={request !== undefined}
          requestMessage={request?.message ?? null}
          runInputs={props.runInputs}
          runOutputs={props.runOutputs}
          onOpenRun={props.onOpenRun}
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
    </PanelShell>
  );
}
