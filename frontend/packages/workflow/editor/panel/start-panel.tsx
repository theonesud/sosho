import { useEffect, useRef, useState } from "react";
import { Field, Segmented, SwitchField, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { TypeKindSelect, TypeNested } from "../../forms/type-editor";
import { ValueField } from "../../forms/value-field";
import type { NodeOf, Port, StartMethod } from "../../model/schema/workflow";
import { cleanName, TEXT, typeLabel } from "../../model/value-type";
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
  open,
  onToggle,
  onChange,
  onRemove,
}: {
  readonly port: Port;
  readonly at: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (port: Port) => void;
  readonly onRemove: () => void;
}) {
  const label = `Workflow input ${at + 1}`;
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
          <span className="summary-name">{port.name}</span>
          <span className="summary-meta">{typeLabel(port.type)}</span>
          {port.required ? <span className="summary-tag">Required</span> : null}
        </button>
        <IconTip icon="x" label={`Remove ${label}`} onClick={onRemove} />
      </div>
      {open ? (
        <div className="summary-body">
          <div className="card-row">
            <div className="value-row-field">
              <TextField
                label={`${label} name`}
                value={port.name}
                onChange={(name) => onChange({ ...port, name: cleanName(name) })}
              />
            </div>
            <div className="switch-row">
              <SwitchField
                label={`${label} required`}
                checked={port.required}
                onChange={(required) => onChange({ ...port, required })}
              />
              <span className="switch-tag">Req</span>
            </div>
          </div>
          <div className="card-grid">
            <Field label="Type">
              <TypeKindSelect
                type={port.type}
                label={label}
                onChange={(type) => onChange({ ...port, type, default: null })}
              />
            </Field>
            <Field label="Default">
              <ValueField
                type={port.type}
                value={port.default ?? undefined}
                label={`${label} default`}
                onChange={(value) => onChange({ ...port, default: value ?? null })}
              />
            </Field>
          </div>
          <TypeNested
            type={port.type}
            label={label}
            onChange={(type) => onChange({ ...port, type, default: null })}
          />
        </div>
      ) : null}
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
  if (method.kind === "manual") {
    return <p className="muted">Starts when you click Run.</p>;
  }
  if (method.kind === "webhook") {
    return (
      <Field label="Webhook path">
        <div className="prefix-field">
          <span className="prefix-tag">/webhook/</span>
          <TextField
            label="Webhook path"
            value={method.path}
            mono
            onChange={(path) => onChange({ kind: "webhook", path: cleanName(path) })}
          />
        </div>
      </Field>
    );
  }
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
      {inputs.length > 0 ? (
        <div className="sub-group">
          <span className="field-label">Scheduled values</span>
          {inputs.map((port) => (
            <Field key={port.name} label={port.name}>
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
        </div>
      ) : null}
    </>
  );
}

function nextMethod(kind: StartMethod["kind"]): StartMethod {
  if (kind === "webhook") return { kind, path: "" };
  if (kind === "schedule") return { kind, cron: "", values: {} };
  return { kind };
}

export function StartPanel({ node, onChange }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { inputs, method } = node.settings;
  const prevLen = useRef(inputs.length);
  useEffect(() => {
    if (inputs.length > prevLen.current) {
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(".summary-item[data-open]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      });
    }
    prevLen.current = inputs.length;
  }, [inputs.length]);
  const setInputs = (next: readonly Port[]) =>
    onChange({ ...node, settings: { ...node.settings, inputs: [...next] } });
  const removeInput = (at: number) => {
    setInputs(inputs.filter((_, i) => i !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
  };
  return (
    <>
      <Section
        title="Workflow inputs"
        action={
          <IconTip
            icon="plus"
            label="Add workflow input"
            onClick={() => {
              setInputs([
                ...inputs,
                { name: freshName(inputs), type: TEXT, required: true, default: null },
              ]);
              setOpenIndex(inputs.length);
            }}
          />
        }
      >
        {inputs.length === 0 ? (
          <p className="muted">No inputs yet.</p>
        ) : (
          <div className="summary-list" ref={listRef}>
            {inputs.map((port, at) => (
              <InputRow
                // biome-ignore lint/suspicious/noArrayIndexKey: names are edited in place
                key={at}
                port={port}
                at={at}
                open={openIndex === at}
                onToggle={() => setOpenIndex(openIndex === at ? null : at)}
                onChange={(next) => setInputs(inputs.map((p, i) => (i === at ? next : p)))}
                onRemove={() => removeInput(at)}
              />
            ))}
          </div>
        )}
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
