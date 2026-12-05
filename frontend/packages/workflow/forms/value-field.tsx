import { NumberField, SelectField, SwitchField, TextField } from "../../../shell/ui/controls";
import { Icon, IconTip } from "../../../shell/ui/primitives";
import type { JsonValue } from "../model/schema/json";
import { isJsonObject } from "../model/schema/json";
import type { ValueType } from "../model/schema/workflow";
import { emptyValue } from "../model/value-type";

interface Props {
  readonly type: ValueType;
  readonly value: JsonValue | undefined;
  readonly label: string;
  readonly multiline?: boolean;
  readonly placeholder?: string;
  readonly onChange: (value: JsonValue | undefined) => void;
}

function listValue(value: JsonValue | undefined): readonly JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function ListField({
  type,
  value,
  label,
  onChange,
}: Props & { type: { kind: "list"; item: ValueType } }) {
  const rows = listValue(value);
  const replace = (at: number, next: JsonValue | undefined) =>
    onChange(rows.map((row, index) => (index === at ? (next ?? emptyValue(type.item)) : row)));
  return (
    <div className="value-list">
      {rows.map((row, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: list rows have no identity
        <div className="value-row" key={at}>
          <div className="value-row-field">
            <ValueField
              type={type.item}
              value={row}
              label={`${label} ${at + 1}`}
              onChange={(next) => replace(at, next)}
            />
          </div>
          <IconTip
            icon="x"
            label={`Remove ${label} ${at + 1}`}
            onClick={() => onChange(rows.filter((_, index) => index !== at))}
          />
        </div>
      ))}
      <button
        type="button"
        className="add-row"
        onClick={() => onChange([...rows, emptyValue(type.item)])}
      >
        <Icon name="plus" size={14} />
        <span>Add row</span>
      </button>
    </div>
  );
}

function ObjectField({
  type,
  value,
  label,
  onChange,
}: Props & { type: { kind: "object"; fields: readonly { name: string; type: ValueType }[] } }) {
  const current = isJsonObject(value) ? value : {};
  return (
    <div className="value-object">
      {type.fields.map((field) => (
        <div className="value-object-field" key={field.name}>
          <span className="field-label">{field.name}</span>
          <ValueField
            type={field.type}
            value={current[field.name]}
            label={`${label} ${field.name}`}
            onChange={(next) =>
              onChange({ ...current, [field.name]: next ?? emptyValue(field.type) })
            }
          />
        </div>
      ))}
    </div>
  );
}

export function ValueField(props: Props) {
  const { type, value, label, multiline, placeholder, onChange } = props;
  switch (type.kind) {
    case "text":
      return (
        <TextField
          label={label}
          value={typeof value === "string" ? value : ""}
          {...(multiline === undefined ? {} : { multiline })}
          {...(placeholder === undefined ? {} : { placeholder })}
          onChange={(next) => onChange(next === "" ? undefined : next)}
        />
      );
    case "number":
      return (
        <NumberField
          label={label}
          value={typeof value === "number" ? value : null}
          {...(placeholder === undefined ? {} : { placeholder })}
          onChange={(next) => onChange(next === null ? undefined : next)}
        />
      );
    case "yes_no":
      return (
        <SwitchField label={label} checked={value === true} onChange={(next) => onChange(next)} />
      );
    case "choice":
      return (
        <SelectField
          label={label}
          value={typeof value === "string" ? value : null}
          options={type.options.map((option) => ({ value: option, label: option }))}
          onChange={(next) => onChange(next)}
        />
      );
    case "list":
      return <ListField {...props} type={type} />;
    case "object":
      return <ObjectField {...props} type={type} />;
  }
}
