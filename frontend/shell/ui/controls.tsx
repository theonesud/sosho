import { Input } from "@ui-sdk/react/input";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Textarea } from "@ui-sdk/react/textarea";
import type { ReactNode } from "react";

export interface Option {
  readonly value: string;
  readonly label: string;
}

interface TextProps {
  readonly label: string;
  readonly value: string;
  readonly multiline?: boolean;
  readonly mono?: boolean;
  readonly type?: "text" | "time";
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}

export function TextField({
  label,
  value,
  multiline,
  mono,
  type = "text",
  placeholder,
  onChange,
}: TextProps) {
  const common = {
    "aria-label": label,
    value,
    spellCheck: false,
    ...(placeholder === undefined ? {} : { placeholder }),
    className: mono ? "mono" : "",
    onValueChange: (next: string) => onChange(next),
  };
  return multiline ? (
    <Textarea {...common} rows={3} autoResize />
  ) : (
    <Input {...common} type={type} autoComplete="off" />
  );
}

interface NumberProps {
  readonly label: string;
  readonly value: number | null;
  readonly min?: number;
  readonly max?: number;
  readonly integer?: boolean;
  readonly placeholder?: string;
  readonly onChange: (value: number | null) => void;
}

export function NumberField({
  label,
  value,
  min,
  max,
  integer = false,
  placeholder,
  onChange,
}: NumberProps) {
  return (
    <NumberInput
      value={value}
      step={integer ? 1 : 0.1}
      largeStep={integer ? 10 : 1}
      {...(min === undefined ? {} : { min })}
      {...(max === undefined ? {} : { max })}
      onValueChange={(next) => onChange(next)}
    >
      <NumberInputGroup>
        <NumberInputDecrement aria-label={`Decrease ${label}`} />
        <NumberInputControl
          aria-label={label}
          {...(placeholder === undefined ? {} : { placeholder })}
        />
        <NumberInputIncrement aria-label={`Increase ${label}`} />
      </NumberInputGroup>
    </NumberInput>
  );
}

interface SwitchProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

export function SwitchField({ label, checked, onChange }: SwitchProps) {
  return (
    <Switch aria-label={label} checked={checked} onCheckedChange={(next) => onChange(next)}>
      <SwitchThumb />
    </Switch>
  );
}

interface SelectProps {
  readonly label: string;
  readonly value: string | null;
  readonly options: readonly Option[];
  readonly placeholder?: string;
  readonly onChange: ((value: string) => boolean) | ((value: string) => void);
}

export function SelectField({
  label,
  value,
  options,
  placeholder = "Choose",
  onChange,
}: SelectProps) {
  const known =
    value === null || value === "" || options.some((o) => o.value === value)
      ? options
      : [...options, { value, label: value }];
  const current = value === "" ? null : value;
  const shown = known.find((option) => option.value === current)?.label ?? placeholder;
  return (
    <Select
      value={current}
      placeholder={placeholder}
      onValueChange={(next, details) => {
        if (typeof next === "string" && onChange(next) === false) details.cancel();
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue>{shown}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {known.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface SegmentedProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: SegmentedProps<T>) {
  return (
    <SegmentedControl
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const chosen = options.find((entry) => entry.value === next);
        if (chosen) onChange(chosen.value);
      }}
    >
      <SegmentedControlIndicator />
      {options.map((entry) => (
        <SegmentedControlItem key={entry.value} value={entry.value}>
          {entry.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

export interface FieldIssue {
  readonly severity: "error" | "missing";
  readonly message: string;
}

interface FieldProps {
  readonly label?: string | undefined;
  readonly hint?: ReactNode;
  readonly problem?: FieldIssue | null | undefined;
  readonly inline?: boolean;
  readonly children: ReactNode;
}

export function Field({ label, hint, problem, inline = false, children }: FieldProps) {
  return (
    <div
      className="field"
      data-inline={inline ? "" : undefined}
      data-severity={problem ? problem.severity : undefined}
    >
      {label === undefined ? null : <span className="field-label">{label}</span>}
      {children}
      {hint === undefined ? null : <span className="field-hint">{hint}</span>}
      {problem ? (
        <span className="field-problem" role="alert">
          {problem.message}
        </span>
      ) : null}
    </div>
  );
}
