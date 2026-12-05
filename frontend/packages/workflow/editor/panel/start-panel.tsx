import { Field, Segmented, SwitchField, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { TypeEditor } from "../../forms/type-editor";
import { ValueField } from "../../forms/value-field";
import type { NodeOf, Port, StartMethod } from "../../model/schema/workflow";
import { cleanName, TEXT } from "../../model/value-type";
import { Section } from "./sections";

type Props = {
  readonly node: NodeOf<"start">;
  readonly onChange: (node: NodeOf<"start">) => void;
};

const METHODS = [
  { value: "manual", label: "Manual" },
  { value: "webhook", label: "Webhook" },
  { value: "schedule", label: "Schedule" },
] as const;

function freshName(inputs: readonly Port[]): string {
  const taken = new Set(inputs.map((input) => input.name));
  let at = 1;
  while (taken.has(`input${at}`)) at += 1;
  return `input${at}`;
}

function InputRow({
  port,
  at,
  onChange,
  onRemove,
}: {
  readonly port: Port;
  readonly at: number;
  readonly onChange: (port: Port) => void;
  readonly onRemove: () => void;
}) {
  const label = `Workflow input ${at + 1}`;
  return (
    <div className="named-row">
      <div className="value-row">
        <div className="value-row-field">
          <TextField
            label={`${label} name`}
            value={port.name}
            onChange={(name) => onChange({ ...port, name: cleanName(name) })}
          />
        </div>
        <IconTip icon="x" label={`Remove ${label}`} onClick={onRemove} />
      </div>
      <TypeEditor
        type={port.type}
        label={label}
        onChange={(type) => onChange({ ...port, type, default: null })}
      />
      <Field label="Default">
        <ValueField
          type={port.type}
          value={port.default ?? undefined}
          label={`${label} default`}
          onChange={(value) => onChange({ ...port, default: value ?? null })}
        />
      </Field>
      <div className="switch-row">
        <SwitchField
          label={`${label} required`}
          checked={port.required}
          onChange={(required) => onChange({ ...port, required })}
        />
        <span>Required</span>
      </div>
    </div>
  );
}

function MethodFields({
  method,
  inputs,
  onChange,
}: {
  readonly method: StartMethod;
  readonly inputs: readonly Port[];
  readonly onChange: (method: StartMethod) => void;
}) {
  if (method.kind === "webhook") {
    return (
      <Field label="Webhook path">
        <TextField
          label="Webhook path"
          value={method.path}
          mono
          onChange={(path) => onChange({ kind: "webhook", path: cleanName(path) })}
        />
      </Field>
    );
  }
  if (method.kind !== "schedule") return null;
  return (
    <>
      <Field label="Cron" hint="Five fields, in UTC.">
        <TextField
          label="Cron"
          value={method.cron}
          mono
          placeholder="0 9 * * *"
          onChange={(cron) => onChange({ ...method, cron })}
        />
      </Field>
      {inputs.map((port) => (
        <Field key={port.name} label={`Scheduled value of ${port.name}`}>
          <ValueField
            type={port.type}
            value={method.values[port.name]}
            label={`Scheduled value of ${port.name}`}
            onChange={(value) => {
              const rest = Object.fromEntries(
                Object.entries(method.values).filter(([name]) => name !== port.name),
              );
              onChange({
                ...method,
                values: value === undefined ? rest : { ...rest, [port.name]: value },
              });
            }}
          />
        </Field>
      ))}
    </>
  );
}

function nextMethod(kind: StartMethod["kind"]): StartMethod {
  if (kind === "webhook") return { kind, path: "" };
  if (kind === "schedule") return { kind, cron: "", values: {} };
  return { kind };
}

export function StartPanel({ node, onChange }: Props) {
  const { inputs, method } = node.settings;
  const setInputs = (next: readonly Port[]) =>
    onChange({ ...node, settings: { ...node.settings, inputs: [...next] } });
  return (
    <>
      <Section title="Workflow inputs">
        {inputs.map((port, at) => (
          <InputRow
            // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
            key={at}
            port={port}
            at={at}
            onChange={(next) => setInputs(inputs.map((p, i) => (i === at ? next : p)))}
            onRemove={() => setInputs(inputs.filter((_, i) => i !== at))}
          />
        ))}
        <button
          type="button"
          className="add-row"
          onClick={() =>
            setInputs([
              ...inputs,
              { name: freshName(inputs), type: TEXT, required: true, default: null },
            ])
          }
        >
          <Icon name="plus" size={14} />
          <span>Add input</span>
        </button>
      </Section>
      <Section title="Start method">
        <Segmented
          label="Start method"
          value={method.kind}
          options={METHODS}
          onChange={(kind) => {
            if (kind !== method.kind) {
              onChange({ ...node, settings: { ...node.settings, method: nextMethod(kind) } });
            }
          }}
        />
        <MethodFields
          method={method}
          inputs={inputs}
          onChange={(next) => onChange({ ...node, settings: { ...node.settings, method: next } })}
        />
      </Section>
    </>
  );
}
