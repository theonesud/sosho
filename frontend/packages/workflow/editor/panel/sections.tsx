import type { ReactNode } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import { ValueField } from "../../forms/value-field";
import type { JsonValue } from "../../model/schema/json";
import type { Wire, WorkflowNode } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";

export function Section({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="panel-section">
      <div className="panel-section-head">
        <h4 className="panel-section-title">{title}</h4>
        {action}
      </div>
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
          <div className="port-card" key={port.name}>
            <div className="port-card-head">
              <span className="port-card-name">{port.name}</span>
              <span className="port-card-type">{typeLabel(port.type)}</span>
              {wire === undefined && value !== undefined ? (
                <IconTip
                  icon="x"
                  label={`Clear value of ${port.name}`}
                  onClick={() => setFixed(port.name, undefined)}
                />
              ) : null}
            </div>
            {wire ? (
              <span className="wired-pill">
                From {labelOf(wire.from_node)}, {wire.from_port}
              </span>
            ) : (
              <>
                <ValueField
                  type={port.type}
                  value={value}
                  label={`Value of ${port.name}`}
                  multiline
                  onChange={(next) => setFixed(port.name, next)}
                />
                {hint ? <span className="field-hint">{hint}</span> : null}
              </>
            )}
          </div>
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
