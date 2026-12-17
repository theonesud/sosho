import { useState } from "react";
import { Field } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import { ValueField } from "../../forms/value-field";
import { fieldProblem } from "../../model/problems";
import type { Port, Problem } from "../../model/schema/workflow";
import { scheduledState } from "../../model/trigger";
import { TEXT, typeLabel } from "../../model/value-type";
import { valueText } from "../../parts/values";
import { PortState } from "../../view/port-state";
import { Section } from "../../view/section";

interface Props {
  readonly nodeId: string;
  readonly inputs: readonly Port[];
  readonly scheduled: boolean;
  readonly problems: readonly Problem[];
  readonly onChange: (inputs: readonly Port[]) => void;
}

export function freshName(inputs: readonly Port[]): string {
  const taken = new Set(inputs.map((input) => input.name));
  let at = 1;
  while (taken.has(`input${at}`)) at += 1;
  return `input${at}`;
}

export function defaultText(port: Port): string | null {
  if (port.default === null) return null;
  const text = valueText(port.default).replace(/\s+/g, " ");
  return text.length <= 24 ? text : `${text.slice(0, 23)}…`;
}

interface RowProps {
  readonly nodeId: string;
  readonly port: Port;
  readonly at: number;
  readonly open: boolean;
  readonly scheduled: boolean;
  readonly focusName: boolean;
  readonly problems: readonly Problem[];
  readonly onToggle: () => void;
  readonly onChange: (port: Port) => void;
  readonly onRemove: () => void;
}

import { TypedFieldRow } from "./typed-field-row";

function InputRow({
  nodeId,
  port,
  at,
  open,
  scheduled,
  focusName,
  problems,
  onToggle,
  onChange,
  onRemove,
}: RowProps) {
  const label = `Input ${at + 1}`;
  const issue = (key: string) => fieldProblem(problems, nodeId, ["settings", "inputs", at, key]);
  const shown = defaultText(port);
  return (
    <TypedFieldRow
      name={port.name}
      type={port.type}
      label={label}
      meta={shown === null ? typeLabel(port.type) : `${typeLabel(port.type)}, default: ${shown}`}
      open={open}
      focusName={focusName}
      removeLabel="Remove input"
      nameProblem={issue("name")}
      typeProblem={issue("type")}
      headExtra={scheduled ? <PortState state={scheduledState(port)} /> : null}
      onToggle={onToggle}
      onRemove={onRemove}
      onNameChange={(name) => onChange({ ...port, name })}
      onTypeChange={(type) => onChange({ ...port, type, default: null })}
    >
      <Field label="Default" problem={issue("default")}>
        <ValueField
          type={port.type}
          value={port.default ?? undefined}
          label={`${label} default`}
          onChange={(value) => onChange({ ...port, default: value ?? null })}
        />
      </Field>
    </TypedFieldRow>
  );
}

export function StartInputs({ nodeId, inputs, scheduled, problems, onChange }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const remove = (at: number) => {
    onChange(inputs.filter((_, i) => i !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
    setFresh(null);
  };
  return (
    <Section
      title="Inputs"
      hint="Values you give when the workflow starts."
      action={
        <IconTip
          icon="plus"
          label="Add input"
          onClick={() => {
            onChange([...inputs, { name: freshName(inputs), type: TEXT, default: null }]);
            setOpenIndex(inputs.length);
            setFresh(inputs.length);
          }}
        />
      }
    >
      {inputs.length === 0 ? null : (
        <div className="summary-list">
          {inputs.map((port, at) => (
            <InputRow
              // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
              key={at}
              nodeId={nodeId}
              port={port}
              at={at}
              open={openIndex === at}
              scheduled={scheduled}
              focusName={fresh === at}
              problems={problems}
              onToggle={() => {
                setOpenIndex(openIndex === at ? null : at);
                setFresh(null);
              }}
              onChange={(next) => onChange(inputs.map((p, i) => (i === at ? next : p)))}
              onRemove={() => remove(at)}
            />
          ))}
        </div>
      )}
    </Section>
  );
}
