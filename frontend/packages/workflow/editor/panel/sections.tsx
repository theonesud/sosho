import type { ReactNode } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import { ValueField } from "../../forms/value-field";
import type { JsonValue } from "../../model/schema/json";
import type { Wire, WorkflowNode } from "../../model/schema/workflow";

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="panel-section">
      <h4 className="panel-section-title">{title}</h4>
      {children}
    </section>
  );
}

interface InputsProps {
  readonly node: WorkflowNode;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly onChange: (node: WorkflowNode) => void;
}

export function InputValues({ node, wires, labelOf, onChange }: InputsProps) {
  if (node.inputs.length === 0) return null;
  const setFixed = (name: string, value: JsonValue | undefined) => {
    const rest = Object.fromEntries(Object.entries(node.fixed).filter(([key]) => key !== name));
    onChange({ ...node, fixed: value === undefined ? rest : { ...rest, [name]: value } });
  };
  return (
    <Section title="Inputs">
      {node.inputs.map((port) => {
        const wire = wires.find((w) => w.to_node === node.id && w.to_port === port.name);
        const value = node.fixed[port.name];
        const hint =
          port.default !== null && wire === undefined
            ? `Default: ${JSON.stringify(port.default)}`
            : null;
        return (
          <Field key={port.name} label={port.name} hint={hint}>
            {wire ? (
              <span className="wired-note">
                From {labelOf(wire.from_node)}, {wire.from_port}
              </span>
            ) : (
              <div className="value-row">
                <div className="value-row-field">
                  <ValueField
                    type={port.type}
                    value={value}
                    label={`Value of ${port.name}`}
                    multiline
                    onChange={(next) => setFixed(port.name, next)}
                  />
                </div>
                {value === undefined ? null : (
                  <IconTip
                    icon="x"
                    label={`Clear value of ${port.name}`}
                    onClick={() => setFixed(port.name, undefined)}
                  />
                )}
              </div>
            )}
          </Field>
        );
      })}
    </Section>
  );
}

interface ChipProps {
  readonly label: string;
  readonly noun: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
}

export function ChipPicker({ label, noun, options, value, onChange }: ChipProps) {
  const remaining = options.filter((option) => !value.includes(option.value));
  return (
    <Field label={label}>
      {value.length === 0 ? null : (
        <div className="chips">
          {value.map((entry) => (
            <span className="chip" key={entry}>
              <span>{entry}</span>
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
