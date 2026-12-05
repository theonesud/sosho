import { SelectField, TextField } from "../../../shell/ui/controls";
import { Icon, IconTip } from "../../../shell/ui/primitives";
import type { NamedType, ValueType } from "../model/schema/workflow";
import { cleanName, TEXT, TYPE_KINDS, typeOfKind } from "../model/value-type";

interface TypeProps {
  readonly type: ValueType;
  readonly label: string;
  readonly onChange: (type: ValueType) => void;
}

function ChoiceOptions({
  options,
  label,
  onChange,
}: {
  readonly options: readonly string[];
  readonly label: string;
  readonly onChange: (options: readonly string[]) => void;
}) {
  return (
    <div className="type-nested">
      {options.map((option, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: options are edited by position
        <div className="value-row" key={at}>
          <div className="value-row-field">
            <TextField
              label={`${label} option ${at + 1}`}
              value={option}
              onChange={(next) => onChange(options.map((o, i) => (i === at ? next : o)))}
            />
          </div>
          <IconTip
            icon="x"
            label={`Remove ${label} option ${at + 1}`}
            onClick={() => onChange(options.filter((_, i) => i !== at))}
          />
        </div>
      ))}
      <button
        type="button"
        className="add-row"
        onClick={() => onChange([...options, `option${options.length + 1}`])}
      >
        <Icon name="plus" size={14} />
        <span>Add option</span>
      </button>
    </div>
  );
}

export function TypeEditor({ type, label, onChange }: TypeProps) {
  return (
    <div className="type-editor">
      <SelectField
        label={`${label} type`}
        value={type.kind}
        options={TYPE_KINDS.map((entry) => ({ value: entry.kind, label: entry.label }))}
        onChange={(next) => {
          const kind = TYPE_KINDS.find((entry) => entry.kind === next)?.kind;
          if (kind && kind !== type.kind) onChange(typeOfKind(kind));
        }}
      />
      {type.kind === "choice" ? (
        <ChoiceOptions
          options={type.options}
          label={label}
          onChange={(options) => onChange({ kind: "choice", options })}
        />
      ) : null}
      {type.kind === "list" ? (
        <div className="type-nested">
          <TypeEditor
            type={type.item}
            label={`${label} item`}
            onChange={(item) => onChange({ kind: "list", item })}
          />
        </div>
      ) : null}
      {type.kind === "object" ? (
        <div className="type-nested">
          <NamedTypeList
            items={type.fields}
            label={`${label} field`}
            addLabel="Add field"
            onChange={(fields) => onChange({ kind: "object", fields })}
          />
        </div>
      ) : null}
    </div>
  );
}

interface ListProps {
  readonly items: readonly NamedType[];
  readonly label: string;
  readonly addLabel: string;
  readonly onChange: (items: readonly NamedType[]) => void;
}

function freshName(items: readonly NamedType[]): string {
  const taken = new Set(items.map((item) => item.name));
  let at = 1;
  while (taken.has(at === 1 ? "field" : `field${at}`)) at += 1;
  return at === 1 ? "field" : `field${at}`;
}

export function NamedTypeList({ items, label, addLabel, onChange }: ListProps) {
  const replace = (at: number, next: NamedType) =>
    onChange(items.map((item, index) => (index === at ? next : item)));
  return (
    <div className="named-list">
      {items.map((item, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: items are edited by position
        <div className="named-row" key={at}>
          <div className="value-row">
            <div className="value-row-field">
              <TextField
                label={`${label} ${at + 1} name`}
                value={item.name}
                onChange={(next) => replace(at, { ...item, name: cleanName(next) })}
              />
            </div>
            <IconTip
              icon="x"
              label={`Remove ${label} ${at + 1}`}
              onClick={() => onChange(items.filter((_, index) => index !== at))}
            />
          </div>
          <TypeEditor
            type={item.type}
            label={`${label} ${at + 1}`}
            onChange={(next) => replace(at, { ...item, type: next })}
          />
        </div>
      ))}
      <button
        type="button"
        className="add-row"
        onClick={() => onChange([...items, { name: freshName(items), type: TEXT }])}
      >
        <Icon name="plus" size={14} />
        <span>{addLabel}</span>
      </button>
    </div>
  );
}
