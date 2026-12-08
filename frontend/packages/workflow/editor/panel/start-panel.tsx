import { Segmented } from "../../../../shell/ui/controls";
import { fieldProblem } from "../../model/problems";
import type { NodeOf, Port, Problem, StartMethod } from "../../model/schema/workflow";
import { localTimeZone, startMethodFor } from "../../model/trigger";
import { SchedulePicker } from "../../view/schedule-picker";
import { Section } from "../../view/section";
import { WebhookUrl } from "../../view/webhook-url";
import { StartInputs } from "./start-inputs";

type Props = {
  readonly node: NodeOf<"start">;
  readonly workflowId: string;
  readonly problems: readonly Problem[];
  readonly onChange: (node: NodeOf<"start">) => void;
};

const METHODS = [
  { value: "manual", label: "Manual" },
  { value: "webhook", label: "Webhook" },
  { value: "schedule", label: "Schedule" },
] as const;

function Trigger({
  nodeId,
  method,
  workflowId,
  problems,
  onChange,
}: {
  readonly nodeId: string;
  readonly method: StartMethod;
  readonly workflowId: string;
  readonly problems: readonly Problem[];
  readonly onChange: (method: StartMethod) => void;
}) {
  const at = (key: string) => fieldProblem(problems, nodeId, ["settings", "method", key]);
  if (method.kind === "webhook") {
    return (
      <WebhookUrl
        workflowId={workflowId}
        method={method}
        problem={at("path")}
        onChange={onChange}
      />
    );
  }
  if (method.kind === "schedule") {
    return (
      <SchedulePicker
        method={method}
        cronProblem={at("cron")}
        zoneProblem={at("timezone")}
        onChange={onChange}
      />
    );
  }
  return <p className="muted">Press Run to start the workflow.</p>;
}

export function StartPanel({ node, workflowId, problems, onChange }: Props) {
  const { inputs, method } = node.settings;
  const setMethod = (next: StartMethod) =>
    onChange({ ...node, settings: { ...node.settings, method: next } });
  const setInputs = (next: readonly Port[]) =>
    onChange({ ...node, settings: { ...node.settings, inputs: [...next] } });
  return (
    <>
      <Section title="Trigger">
        <Segmented
          label="Trigger"
          value={method.kind}
          options={METHODS}
          onChange={(kind) => {
            if (kind !== method.kind) setMethod(startMethodFor(kind, localTimeZone()));
          }}
        />
        <Trigger
          nodeId={node.id}
          method={method}
          workflowId={workflowId}
          problems={problems}
          onChange={setMethod}
        />
      </Section>
      <StartInputs
        nodeId={node.id}
        inputs={inputs}
        scheduled={method.kind === "schedule"}
        problems={problems}
        onChange={setInputs}
      />
    </>
  );
}
