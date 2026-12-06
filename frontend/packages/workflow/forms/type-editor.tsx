import { useEffect, useRef, useState } from "react";
import { SelectField, TextField } from "../../../shell/ui/controls";
import { Icon, IconTip } from "../../../shell/ui/primitives";
import type { NamedType, ValueType } from "../model/schema/workflow";
import { cleanName, TEXT, TYPE_KINDS, typeLabel, typeOfKind } from "../model/value-type";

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

export function TypeKindSelect({ type, label, onChange }: TypeProps) {
  return (
    <SelectField
      label={`${label} type`}
      value={type.kind}
      options={TYPE_KINDS.map((entry) => ({ value: entry.kind, label: entry.label }))}
      onChange={(next) => {
        const kind = TYPE_KINDS.find((entry) => entry.kind === next)?.kind;
        if (kind && kind !== type.kind) onChange(typeOfKind(kind));
      }}
    />
  );
}

export function TypeNested({ type, label, onChange }: TypeProps) {
  if (type.kind === "choice") {
    return (
      <ChoiceOptions
        options={type.options}
        label={label}
        onChange={(options) => onChange({ kind: "choice", options })}
      />
    );
  }
  if (type.kind === "list") {
    return (
      <div className="type-nested">
        <TypeEditor
          type={type.item}
          label={`${label} item`}
          onChange={(item) => onChange({ kind: "list", item })}
        />
      </div>
    );
  }
  if (type.kind === "object") {
    return (
      <div className="type-nested">
        <NamedTypeList
          items={type.fields}
          label={`${label} field`}
          addLabel="Add field"
          onChange={(fields) => onChange({ kind: "object", fields })}
        />
      </div>
    );
  }
  return null;
}

export function TypeEditor({ type, label, onChange }: TypeProps) {
  return (
    <div className="type-editor">
      <TypeKindSelect type={type} label={label} onChange={onChange} />
      <TypeNested type={type} label={label} onChange={onChange} />
    </div>
  );
}

interface ListProps {
  readonly items: readonly NamedType[];
  readonly label: string;
  readonly addLabel: string;
  readonly hideAdd?: boolean;
  readonly collapsible?: boolean;
  readonly emptyLabel?: string;
  readonly onChange: (items: readonly NamedType[]) => void;
}

export function freshNamedType(items: readonly NamedType[]): string {
  const taken = new Set(items.map((item) => item.name));
  let at = 1;
  while (taken.has(at === 1 ? "field" : `field${at}`)) at += 1;
  return at === 1 ? "field" : `field${at}`;
}

export function NamedTypeList({
  items,
  label,
  addLabel,
  hideAdd = false,
  collapsible = false,
  emptyLabel,
  onChange,
}: ListProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const prevLen = useRef(items.length);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (collapsible && items.length > prevLen.current) {
      setOpenIndex(items.length - 1);
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(".summary-item[data-open]")
          ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      });
    }
    prevLen.current = items.length;
  }, [collapsible, items.length]);

  const replace = (at: number, next: NamedType) =>
    onChange(items.map((item, index) => (index === at ? next : item)));
  const remove = (at: number) => {
    onChange(items.filter((_, index) => index !== at));
    if (openIndex === at) setOpenIndex(null);
    else if (openIndex !== null && openIndex > at) setOpenIndex(openIndex - 1);
  };

  if (items.length === 0 && emptyLabel) {
    return <p className="muted">{emptyLabel}</p>;
  }

  return (
    <div className="named-list">
      {collapsible ? (
        <div className="summary-list" ref={listRef}>
          {items.map((item, at) => {
            const open = openIndex === at;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: items are edited by position
              <div className="summary-item" data-open={open ? "" : undefined} key={at}>
                <div className="summary-head">
                  <button
                    type="button"
                    className="summary-row"
                    aria-expanded={open}
                    onClick={() => setOpenIndex(open ? null : at)}
                  >
                    <Icon
                      name="chevronRight"
                      size={14}
                      className="summary-chevron"
                      data-open={open ? "" : undefined}
                    />
                    <span className="summary-name">{item.name}</span>
                    <span className="summary-meta">{typeLabel(item.type)}</span>
                  </button>
                  <IconTip
                    icon="x"
                    label={`Remove ${label} ${at + 1}`}
                    onClick={() => remove(at)}
                  />
                </div>
                {open ? (
                  <div className="summary-body">
                    <TextField
                      label={`${label} ${at + 1} name`}
                      value={item.name}
                      onChange={(next) => replace(at, { ...item, name: cleanName(next) })}
                    />
                    <TypeEditor
                      type={item.type}
                      label={`${label} ${at + 1}`}
                      onChange={(next) => replace(at, { ...item, type: next })}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        items.map((item, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items are edited by position
          <div className="item-card" key={at}>
            <div className="card-row">
              <div className="value-row-field">
                <TextField
                  label={`${label} ${at + 1} name`}
                  value={item.name}
                  onChange={(next) => replace(at, { ...item, name: cleanName(next) })}
                />
              </div>
              <IconTip icon="x" label={`Remove ${label} ${at + 1}`} onClick={() => remove(at)} />
            </div>
            <TypeEditor
              type={item.type}
              label={`${label} ${at + 1}`}
              onChange={(next) => replace(at, { ...item, type: next })}
            />
          </div>
        ))
      )}
      {hideAdd ? null : (
        <button
          type="button"
          className="add-row"
          onClick={() => onChange([...items, { name: freshNamedType(items), type: TEXT }])}
        >
          <Icon name="plus" size={14} />
          <span>{addLabel}</span>
        </button>
      )}
    </div>
  );
}
