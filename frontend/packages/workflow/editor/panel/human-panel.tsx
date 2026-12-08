import { useEffect, useRef, useState } from "react";
import { Field, SelectField, SwitchField, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { TypeKindSelect, TypeNested } from "../../forms/type-editor";
import type { DerivedPorts, HumanField, NodeOf } from "../../model/schema/workflow";
import { cleanName, sameType, TEXT, typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";
import { ExpandableText } from "./sections";

type Props = {
  readonly node: NodeOf<"human">;
  readonly ports: DerivedPorts;
  readonly onChange: (node: NodeOf<"human">) => void;
};

const NO_PREFILL = "__none__";

function freshName(fields: readonly HumanField[]): string {
  const taken = new Set(fields.map((field) => field.name));
  let at = 1;
  while (taken.has(`answer${at}`)) at += 1;
  return `answer${at}`;
}

function FieldRow({
  field,
  at,
  inputs,
  open,
  onToggle,
  onChange,
  onRemove,
}: {
  readonly field: HumanField;
  readonly at: number;
  readonly inputs: DerivedPorts["inputs"];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (field: HumanField) => void;
  readonly onRemove: () => void;
}) {
  const label = `Form field ${at + 1}`;
  const reusable = inputs.filter(
    (port) => port.name !== field.prefill && sameType(port.type, field.type),
  );
  const options = [
    { value: NO_PREFILL, label: "No prefill" },
    { value: field.name, label: `New input ${field.name}` },
    ...reusable.map((port) => ({ value: port.name, label: `Input ${port.name}` })),
  ];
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
          {field.prefill ? <span className="summary-tag">Prefill: {field.prefill}</span> : null}
        </button>
        <IconTip icon="x" label={`Remove ${label}`} onClick={onRemove} />
      </div>
      {open ? (
        <div className="summary-body">
          <TextField
            label={`${label} name`}
            value={field.name}
            onChange={(name) => onChange({ ...field, name: cleanName(name) })}
          />
          <div className="card-grid">
            <Field label="Type">
              <TypeKindSelect
                type={field.type}
                label={label}
                onChange={(type) => onChange({ ...field, type, prefill: null })}
              />
            </Field>
            <Field label="Prefill">
              <SelectField
                label={`${label} prefill`}
                value={field.prefill ?? NO_PREFILL}
                options={options}
                onChange={(next) =>
                  onChange({ ...field, prefill: next === NO_PREFILL ? null : next })
                }
              />
            </Field>
          </div>
          <TypeNested
            type={field.type}
            label={label}
            onChange={(type) => onChange({ ...field, type, prefill: null })}
          />
        </div>
      ) : null}
    </div>
  );
}

export function HumanPanel({ node, ports, onChange }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { settings } = node;
  const prevLen = useRef(settings.fields.length);
  useEffect(() => {
    if (settings.fields.length > prevLen.current) {
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(".summary-item[data-open]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      });
    }
    prevLen.current = settings.fields.length;
  }, [settings.fields.length]);
  const setFields = (fields: readonly HumanField[]) =>
    onChange({ ...node, settings: { ...settings, fields: [...fields] } });
  const removeField = (at: number) => {
    setFields(settings.fields.filter((_, i) => i !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
  };
  return (
    <>
      <Section
        title="Message"
        action={
          <ExpandableText
            label="Message"
            value={settings.message}
            onChange={(message) => onChange({ ...node, settings: { ...settings, message } })}
          />
        }
      >
        <TextField
          label="Message"
          value={settings.message}
          multiline
          onChange={(message) => onChange({ ...node, settings: { ...settings, message } })}
        />
        <p className="muted">Each {"{name}"} makes an input.</p>
      </Section>
      <Section
        title="Form fields"
        action={
          <IconTip
            icon="plus"
            label="Add form field"
            onClick={() => {
              setFields([
                ...settings.fields,
                { name: freshName(settings.fields), type: TEXT, prefill: null },
              ]);
              setOpenIndex(settings.fields.length);
            }}
          />
        }
      >
        {settings.fields.length === 0 ? (
          <p className="muted">No form fields.</p>
        ) : (
          <div className="summary-list" ref={listRef}>
            {settings.fields.map((field, at) => (
              <FieldRow
                // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
                key={at}
                field={field}
                at={at}
                inputs={ports.inputs}
                open={openIndex === at}
                onToggle={() => setOpenIndex(openIndex === at ? null : at)}
                onChange={(next) => setFields(settings.fields.map((f, i) => (i === at ? next : f)))}
                onRemove={() => removeField(at)}
              />
            ))}
          </div>
        )}
      </Section>
      <Section title="Behavior">
        <div className="behavior-card">
          <div className="behavior-copy">
            <span className="field-label">Allow reject</span>
            <span className="field-hint">Lets the human stop the run.</span>
          </div>
          <SwitchField
            label="Allow reject"
            checked={settings.allow_reject}
            onChange={(allow_reject) =>
              onChange({ ...node, settings: { ...settings, allow_reject } })
            }
          />
        </div>
      </Section>
    </>
  );
}
