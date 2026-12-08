import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Textarea } from "@ui-sdk/react/textarea";
import { useState } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { Hint, IconTip } from "../../../../shell/ui/primitives";
import { ValueField } from "../../forms/value-field";
import type { JsonValue } from "../../model/schema/json";
import type { Port, ValueSource, Wire, WorkflowNode } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";
import { PortState } from "../../view/port-state";
import { Section } from "../../view/section";

interface InputsProps {
  readonly node: WorkflowNode;
  readonly inputs: readonly Port[];
  readonly sources: Readonly<Record<string, ValueSource>>;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly slots?: boolean;
  readonly title?: string;
  readonly onChange: (node: WorkflowNode) => void;
}

export function ExpandableText({
  label,
  value,
  mono = false,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconTip icon="expand" label={`Expand ${label}`} onClick={() => setOpen(true)} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogBackdrop />
        <DialogContent className="text-expand-dialog">
          <DialogTitle>{label}</DialogTitle>
          <Textarea
            aria-label={label}
            value={value}
            rows={14}
            spellCheck={false}
            className={mono ? "mono" : ""}
            onValueChange={onChange}
          />
          <div className="dialog-actions">
            <DialogClose>Done</DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function stateOf(
  sources: Readonly<Record<string, ValueSource>>,
  port: Port,
  fixed: boolean,
): ValueSource {
  const known = sources[port.name];
  if (known !== undefined) return known;
  if (fixed) return "typed";
  return port.default === null && port.optional !== true ? "missing" : "default";
}

export function WiredRows({
  items,
  sources,
  labelOf,
  slots = false,
}: {
  readonly items: readonly { readonly port: Port; readonly wire: Wire }[];
  readonly sources: Readonly<Record<string, ValueSource>>;
  readonly labelOf: (nodeId: string) => string;
  readonly slots?: boolean;
}) {
  return (
    <div className="wired-list">
      {items.map(({ port, wire }) => (
        <div className="wired-row" key={port.name}>
          <PortState state={stateOf(sources, port, false)} />
          <span className="port-card-name">{port.name}</span>
          <span className="port-card-type">{typeLabel(port.type)}</span>
          <span className="wired-pill">
            {slots ? (
              <>
                ← <span className="mono">{wire.from_port}</span>
              </>
            ) : (
              <>
                {labelOf(wire.from_node)} → <span className="mono">{wire.from_port}</span>
              </>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

export function InputValues({
  node,
  inputs,
  sources,
  wires,
  labelOf,
  slots = false,
  title = "Inputs",
  onChange,
}: InputsProps) {
  if (inputs.length === 0) return null;
  const setFixed = (name: string, value: JsonValue | undefined) => {
    const rest = Object.fromEntries(Object.entries(node.fixed).filter(([key]) => key !== name));
    onChange({ ...node, fixed: value === undefined ? rest : { ...rest, [name]: value } });
  };
  const wired: { readonly port: Port; readonly wire: Wire }[] = [];
  const unwired: Port[] = [];
  for (const port of inputs) {
    const wire = wires.find((w) => w.to_node === node.id && w.to_port === port.name);
    if (wire) wired.push({ port, wire });
    else unwired.push(port);
  }
  return (
    <Section title={title}>
      {wired.length > 0 ? (
        <div className="input-bucket">
          <span className="bucket-label">Wired</span>
          <WiredRows items={wired} sources={sources} labelOf={labelOf} slots={slots} />
        </div>
      ) : null}
      {unwired.length > 0 ? (
        <div className="input-bucket">
          {wired.length > 0 ? <span className="bucket-label">Values</span> : null}
          {unwired.map((port) => {
            const value = node.fixed[port.name];
            const hint = port.default !== null ? `Default: ${JSON.stringify(port.default)}` : null;
            return (
              <div className="port-card" key={port.name}>
                <div className="port-card-head">
                  <PortState state={stateOf(sources, port, value !== undefined)} />
                  <span className="port-card-name">{port.name}</span>
                  <span className="port-card-type">{typeLabel(port.type)}</span>
                  {value === undefined ? null : (
                    <IconTip
                      icon="x"
                      label={`Clear value of ${port.name}`}
                      onClick={() => setFixed(port.name, undefined)}
                    />
                  )}
                </div>
                <ValueField
                  type={port.type}
                  value={value}
                  label={`Value of ${port.name}`}
                  multiline
                  onChange={(next) => setFixed(port.name, next)}
                />
                {hint ? <span className="field-hint">{hint}</span> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </Section>
  );
}

interface ChipProps {
  readonly label: string;
  readonly hideLabel?: boolean;
  readonly noun: string;
  readonly hint?: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
    readonly description?: string;
  }[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
}

export function ChipPicker({
  label,
  hideLabel = false,
  noun,
  hint,
  options,
  value,
  onChange,
}: ChipProps) {
  const remaining = options.filter((option) => !value.includes(option.value));
  const describe = (entry: string) => options.find((option) => option.value === entry)?.description;
  return (
    <Field label={hideLabel ? undefined : label} {...(hint === undefined ? {} : { hint })}>
      {value.length === 0 ? null : (
        <div className="chips">
          {value.map((entry) => (
            <span className="chip" key={entry}>
              {describe(entry) ? (
                <Hint label={describe(entry)} side="top" render={<span />}>
                  {entry}
                </Hint>
              ) : (
                <span>{entry}</span>
              )}
              <IconTip
                icon="x"
                label={`Remove ${noun} ${entry}`}
                side="top"
                onClick={() => onChange(value.filter((other) => other !== entry))}
              />
            </span>
          ))}
        </div>
      )}
      {remaining.length === 0 ? null : (
        <SelectField
          label={`Add ${noun}`}
          value={null}
          options={remaining}
          placeholder={`Add ${noun}`}
          onChange={(next) => onChange([...value, next])}
        />
      )}
    </Field>
  );
}
