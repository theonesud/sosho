import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { Field, TextField } from "../../../../shell/ui/controls";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import { TypeKindSelect, TypeNested } from "../../forms/type-editor";
import type { ValueType } from "../../model/schema/workflow";
import { cleanName, typeLabel } from "../../model/value-type";

type FieldProblem = ComponentProps<typeof Field>["problem"];

interface TypedFieldRowProps {
  readonly name: string;
  readonly type: ValueType;
  readonly label: string;
  readonly meta?: string | undefined;
  readonly open: boolean;
  readonly focusName?: boolean | undefined;
  readonly removeLabel: string;
  readonly nameProblem?: FieldProblem;
  readonly typeProblem?: FieldProblem;
  readonly grid?: boolean | undefined;
  readonly headExtra?: ReactNode;
  readonly children?: ReactNode;
  readonly onToggle: () => void;
  readonly onRemove: () => void;
  readonly onNameChange: (name: string) => void;
  readonly onTypeChange: (type: ValueType) => void;
}

export function TypedFieldRow(props: TypedFieldRowProps) {
  const {
    name,
    type,
    label,
    meta,
    open,
    focusName,
    removeLabel,
    nameProblem,
    typeProblem,
    grid = true,
    headExtra,
    children,
    onToggle,
    onRemove,
    onNameChange,
    onTypeChange,
  } = props;
  const nameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && focusName) nameRef.current?.querySelector("input")?.focus();
  }, [open, focusName]);

  const fields = (
    <>
      <div ref={nameRef}>
        <Field label="Name" problem={nameProblem}>
          <TextField
            label={`${label} name`}
            value={name}
            onChange={(next) => onNameChange(cleanName(next))}
          />
        </Field>
      </div>
      <Field label="Type" problem={typeProblem}>
        <TypeKindSelect type={type} label={label} onChange={onTypeChange} />
      </Field>
    </>
  );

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
          <span className="summary-name">{name}</span>
          <span className="summary-meta">{meta ?? typeLabel(type)}</span>
          {headExtra}
        </button>
        <IconTip icon="x" label={removeLabel} onClick={onRemove} />
      </div>
      {open ? (
        <div className="summary-body">
          {grid ? <div className="card-grid">{fields}</div> : fields}
          <TypeNested type={type} label={label} onChange={onTypeChange} />
          {children}
        </div>
      ) : null}
    </div>
  );
}
