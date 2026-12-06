import { Field, SelectField, SwitchField, TextField } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import { TypeKindSelect, TypeNested } from "../../forms/type-editor";
import type { HumanField, NodeOf } from "../../model/schema/workflow";
import { cleanName, sameType, TEXT } from "../../model/value-type";
import { Section } from "./sections";

type Props = {
  readonly node: NodeOf<"human">;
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
  node,
  onChange,
  onRemove,
}: {
  readonly field: HumanField;
  readonly at: number;
  readonly node: NodeOf<"human">;
  readonly onChange: (field: HumanField) => void;
  readonly onRemove: () => void;
}) {
  const label = `Form field ${at + 1}`;
  const reusable = node.inputs.filter(
    (port) => port.name !== field.prefill && sameType(port.type, field.type),
  );
  const options = [
    { value: NO_PREFILL, label: "No prefill" },
    { value: field.name, label: `New input ${field.name}` },
    ...reusable.map((port) => ({ value: port.name, label: `Input ${port.name}` })),
  ];
  return (
    <div className="item-card">
      <div className="card-row">
        <div className="value-row-field">
          <TextField
            label={`${label} name`}
            value={field.name}
            onChange={(name) => onChange({ ...field, name: cleanName(name) })}
          />
        </div>
        <IconTip icon="x" label={`Remove ${label}`} onClick={onRemove} />
      </div>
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
            onChange={(next) => onChange({ ...field, prefill: next === NO_PREFILL ? null : next })}
          />
        </Field>
      </div>
      <TypeNested
        type={field.type}
        label={label}
        onChange={(type) => onChange({ ...field, type, prefill: null })}
      />
    </div>
  );
}

export function HumanPanel({ node, onChange }: Props) {
  const { settings } = node;
  const setFields = (fields: readonly HumanField[]) =>
    onChange({ ...node, settings: { ...settings, fields: [...fields] } });
  return (
    <>
      <Section title="Message">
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
            onClick={() =>
              setFields([
                ...settings.fields,
                { name: freshName(settings.fields), type: TEXT, prefill: null },
              ])
            }
          />
        }
      >
        {settings.fields.length === 0 ? <p className="muted">No form fields.</p> : null}
        {settings.fields.map((field, at) => (
          <FieldRow
            // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
            key={at}
            field={field}
            at={at}
            node={node}
            onChange={(next) => setFields(settings.fields.map((f, i) => (i === at ? next : f)))}
            onRemove={() => setFields(settings.fields.filter((_, i) => i !== at))}
          />
        ))}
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
