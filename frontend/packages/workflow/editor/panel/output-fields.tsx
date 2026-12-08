import { useEffect, useRef, useState } from "react";
import { Field, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { freshNamedType, TypeKindSelect, TypeNested } from "../../forms/type-editor";
import { fieldProblem } from "../../model/problems";
import type { NamedType, Problem } from "../../model/schema/workflow";
import { cleanName, TEXT, typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";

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
  const nameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && focusName) nameRef.current?.querySelector("input")?.focus();
  }, [open, focusName]);
  const label = `Output ${at + 1}`;
  const issue = (key: string) =>
    fieldProblem(problems, nodeId, ["settings", "output_fields", at, key]);
  return (
    <div className="summary-item" data-open={open ? "" : undefined}>
      <div className="summary-head">
        <button type="button" className="summary-row" aria-expanded={open} onClick={onToggle}>
          <Icon
            name="chevronRight"
            size={14}
            className="summary-chevron"
            data-open={open ? "" : undefined}
          />
          <span className="summary-name">{field.name}</span>
          <span className="summary-meta">{typeLabel(field.type)}</span>
        </button>
        <IconTip icon="x" label="Remove output field" onClick={onRemove} />
      </div>
      {open ? (
        <div className="summary-body">
          <div className="card-grid">
            <div ref={nameRef}>
              <Field label="Name" problem={issue("name")}>
                <TextField
                  label={`${label} name`}
                  value={field.name}
                  onChange={(name) => onChange({ ...field, name: cleanName(name) })}
                />
              </Field>
            </div>
            <Field label="Type" problem={issue("type")}>
              <TypeKindSelect
                type={field.type}
                label={label}
                onChange={(type) => onChange({ ...field, type })}
              />
            </Field>
          </div>
          <TypeNested
            type={field.type}
            label={label}
            onChange={(type) => onChange({ ...field, type })}
          />
        </div>
      ) : null}
    </div>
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
