import { useState } from "react";
import { IconTip } from "../../../../shell/ui/primitives";
import { freshNamedType } from "../../forms/type-editor";
import { fieldProblem } from "../../model/problems";
import type { NamedType, Problem } from "../../model/schema/workflow";
import { TEXT } from "../../model/value-type";
import { Section } from "../../view/section";
import { TypedFieldRow } from "./typed-field-row";

interface Props {
  readonly nodeId: string;
  readonly fields: readonly NamedType[];
  readonly dataName: string;
  readonly decision: boolean;
  readonly problems: readonly Problem[];
  readonly onChange: (fields: readonly NamedType[]) => void;
}

interface RowProps {
  readonly nodeId: string;
  readonly field: NamedType;
  readonly at: number;
  readonly open: boolean;
  readonly focusName: boolean;
  readonly problems: readonly Problem[];
  readonly onToggle: () => void;
  readonly onChange: (field: NamedType) => void;
  readonly onRemove: () => void;
}

function FieldRow({
  nodeId,
  field,
  at,
  open,
  focusName,
  problems,
  onToggle,
  onChange,
  onRemove,
}: RowProps) {
  const label = `Output ${at + 1}`;
  const issue = (key: string) =>
    fieldProblem(problems, nodeId, ["settings", "output_fields", at, key]);
  return (
    <TypedFieldRow
      name={field.name}
      type={field.type}
      label={label}
      open={open}
      focusName={focusName}
      removeLabel="Remove output field"
      nameProblem={issue("name")}
      typeProblem={issue("type")}
      onToggle={onToggle}
      onRemove={onRemove}
      onNameChange={(name) => onChange({ ...field, name })}
      onTypeChange={(type) => onChange({ ...field, type })}
    />
  );
}

export function OutputFields({ nodeId, fields, dataName, decision, problems, onChange }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const add = () => {
    onChange([...fields, { name: freshNamedType(fields), type: TEXT }]);
    setOpenIndex(fields.length);
    setFresh(fields.length);
  };
  const remove = (at: number) => {
    onChange(fields.filter((_, i) => i !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
    setFresh(null);
  };
  const found = fieldProblem(problems, nodeId, ["settings", "output_fields"]);
  const problem = decision && fields.length === 0 ? null : found;
  return (
    <Section
      title="Outputs"
      action={
        fields.length === 0 ? null : <IconTip icon="plus" label="Add output field" onClick={add} />
      }
    >
      {fields.length === 0 ? (
        <>
          <p className="muted">
            {decision ? "This role needs output fields." : `Gives one output: ${dataName}.`}
          </p>
          <button type="button" className="text-button" onClick={add}>
            Add output fields
          </button>
        </>
      ) : (
        <div className="summary-list">
          {fields.map((field, at) => (
            <FieldRow
              // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
              key={at}
              nodeId={nodeId}
              field={field}
              at={at}
              open={openIndex === at}
              focusName={fresh === at}
              problems={problems}
              onToggle={() => {
                setOpenIndex(openIndex === at ? null : at);
                setFresh(null);
              }}
              onChange={(next) => onChange(fields.map((f, i) => (i === at ? next : f)))}
              onRemove={() => remove(at)}
            />
          ))}
        </div>
      )}
      {problem ? (
        <div className="field" data-severity={problem.severity}>
          <span className="field-problem" role="alert">
            {problem.message}
          </span>
        </div>
      ) : null}
    </Section>
  );
}
