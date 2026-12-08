import { Button } from "@ui-sdk/react/button";
import { Callout } from "../../../shell/ui/callout";
import { Icon } from "../../../shell/ui/primitives";
import type { JsonValue } from "../model/schema/json";
import type { NodeRun } from "../model/schema/run";
import type { WorkflowNode } from "../model/schema/workflow";
import type { Attempt } from "../parts/run-state";
import { formatCost, formatDuration, STATUS_LABELS } from "../parts/values";
import { Section } from "../view/section";
import { fillTemplate, type HumanOutcome, humanOutcome, renderPrompt, triggerText } from "./record";
import { usageText } from "./run-facts";
import { useRoleLabel } from "./use-role-label";
import { CopyValue, isProse, TextBlock, Values } from "./value-rows";

const ERROR_TITLES: Readonly<Record<string, string>> = {
  failed: "This node failed.",
  stopped: "This node was stopped.",
  not_run: "This node did not run.",
};

export interface RecordProps {
  readonly node: WorkflowNode;
  readonly attempt: Attempt;
  readonly run: NodeRun | undefined;
  readonly now: number;
  readonly stopCode: string | null;
  readonly waiting: boolean;
  readonly requestMessage: string | null;
  readonly runInputs: Readonly<Record<string, JsonValue>>;
  readonly runOutputs: Readonly<Record<string, JsonValue>>;
  readonly onOpenRun: (workflowId: string, runId: string) => void;
}

function Facts({ node, attempt, run, now }: Pick<RecordProps, "node" | "attempt" | "run" | "now">) {
  const role = useRoleLabel(node.type === "agent" ? node.settings.role : "");
  const rows: [string, string | null][] = [
    ["Time", formatDuration(attempt.startedAt, attempt.finishedAt, now)],
    ["Model", node.type === "agent" ? role : null],
    ["Tokens", usageText(run?.usage)],
    ["Cost", formatCost(run?.usage?.cost)],
  ];
  const shown = rows.filter((row): row is [string, string] => row[1] !== null);
  if (shown.length === 0) return null;
  return (
    <Section title="Details">
      <dl className="facts">
        {shown.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Transcript({ attempt }: { readonly attempt: Attempt }) {
  const values = Object.values(attempt.outputs);
  const duplicate =
    attempt.steps.length === 0 &&
    attempt.text.trim() !== "" &&
    values.length === 1 &&
    attempt.text === String(values[0]);
  if (attempt.steps.length === 0 && (attempt.text === "" || duplicate)) return null;
  return (
    <Section
      title="Transcript"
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
  );
}

function Outcome({ outcome, attempt }: { outcome: HumanOutcome; attempt: Attempt }) {
  if (outcome === "rejected") {
    return (
      <Callout tone="warning" title="A person rejected this request.">
        {attempt.error ?? "The run stopped."}
      </Callout>
    );
  }
  if (outcome === "answered") return <Values title="Answer" values={attempt.outputs} />;
  return null;
}

function Specification(props: RecordProps) {
  const { node, run, attempt } = props;
  const inputs = run?.inputs ?? {};
  if (node.type === "start") {
    return (
      <>
        <Section title="Trigger">
          <p>{triggerText(node.settings.method)}</p>
        </Section>
        <Values
          title="Start values"
          values={Object.keys(attempt.outputs).length > 0 ? attempt.outputs : props.runInputs}
        />
      </>
    );
  }
  if (node.type === "agent") {
    const prompt = renderPrompt(node.settings.user_prompt, inputs);
    return (
      <>
        {prompt ? (
          <Section title="Task">
            <TextBlock label="Prompt as sent" text={prompt} />
          </Section>
        ) : null}
        <Values title="Inputs" values={inputs} />
        <Values title="Outputs" values={attempt.outputs} />
        <Transcript attempt={attempt} />
      </>
    );
  }
  if (node.type === "human") {
    const outcome = humanOutcome(attempt.status, props.stopCode, props.waiting);
    return (
      <>
        <Section title="Request">
          <TextBlock
            label="Message"
            text={props.requestMessage ?? fillTemplate(node.settings.message, inputs)}
          />
        </Section>
        <Values title="Data to review" values={inputs} />
        <Outcome outcome={outcome} attempt={attempt} />
      </>
    );
  }
  if (node.type === "workflow") {
    const inner = run?.sub_run_id ?? null;
    return (
      <>
        <Section title="Inner run">
          <p>{STATUS_LABELS[attempt.status]}</p>
          {inner ? (
            <Button
              data-variant="secondary"
              onClick={() => props.onOpenRun(node.settings.workflow_id, inner)}
            >
              <Icon name="chevronRight" size={14} />
              Open the inner run
            </Button>
          ) : (
            <p className="muted">The inner run did not start.</p>
          )}
        </Section>
        <Values title="Inputs" values={inputs} />
        <Values title="Outputs" values={attempt.outputs} />
      </>
    );
  }
  if (node.type === "end") {
    const values = Object.keys(attempt.outputs).length > 0 ? attempt.outputs : props.runOutputs;
    return <Values title="Outputs" values={values} />;
  }
  return (
    <>
      <Values title="Inputs" values={inputs} />
      <Values title="Outputs" values={attempt.outputs} />
    </>
  );
}

export function NodeRecord(props: RecordProps) {
  const { attempt } = props;
  return (
    <>
      {attempt.error && !(props.node.type === "human" && props.stopCode === "rejected") ? (
        <Callout tone="danger" title={ERROR_TITLES[attempt.status] ?? "This node has an error."}>
          {attempt.error}
        </Callout>
      ) : null}
      <Specification {...props} />
      <Facts node={props.node} attempt={attempt} run={props.run} now={props.now} />
    </>
  );
}
