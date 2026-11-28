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
import { useEffect, useState } from "react";
import type { JsonValue } from "../api/schema";
import { isJsonValue } from "../api/schema";
import { Icon } from "../ui/primitives";
import { NONE } from "./schema-form";

interface TextProps {
  readonly label: string;
  readonly value: string;
  readonly multiline: boolean;
  readonly disabled: boolean;
  readonly mono?: boolean;
  readonly onChange: (value: string) => void;
}

export function TextControl({ label, value, multiline, disabled, mono, onChange }: TextProps) {
  const common = {
    "aria-label": label,
    value,
    disabled,
    spellCheck: false,
    onValueChange: (next: string) => onChange(next),
  };
  const className = mono ? "mono" : "";
  return multiline ? (
    <Textarea {...common} rows={4} autoResize className={className} />
  ) : (
    <Input {...common} autoComplete="off" className={className} />
  );
}

interface NumberProps {
  readonly label: string;
  readonly value: number | null;
  readonly integer: boolean;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: number | null) => void;
}

export function NumberControl({
  label,
  value,
  integer,
  min,
  max,
  disabled,
  onChange,
}: NumberProps) {
  return (
    <NumberInput
      value={value}
      disabled={disabled}
      step={integer ? 1 : 0.1}
      largeStep={integer ? 10 : 1}
      {...(min !== undefined ? { min } : {})}
      {...(max !== undefined ? { max } : {})}
      onValueChange={(next) => onChange(next)}
    >
      <NumberInputGroup>
        <NumberInputDecrement aria-label={`Decrease ${label}`} />
        <NumberInputControl aria-label={label} />
        <NumberInputIncrement aria-label={`Increase ${label}`} />
      </NumberInputGroup>
    </NumberInput>
  );
}

interface SwitchProps {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}

export function SwitchControl({ label, checked, disabled, onChange }: SwitchProps) {
  return (
    <Switch
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onChange(next)}
    >
      <SwitchThumb />
    </Switch>
  );
}

interface JsonProps {
  readonly label: string;
  readonly value: JsonValue | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: JsonValue) => void;
}

const stringify = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? "" : JSON.stringify(value, null, 2);

export function JsonControl({ label, value, disabled, onChange }: JsonProps) {
  const [text, setText] = useState(() => stringify(value));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText((current) => {
      try {
        const parsed: unknown = current.trim() === "" ? null : JSON.parse(current);
        return stringify(isJsonValue(parsed) ? parsed : undefined) === stringify(value)
          ? current
          : stringify(value);
      } catch {
        return current;
      }
    });
  }, [value]);

  function edit(next: string) {
    setText(next);
    try {
      const parsed: unknown = next.trim() === "" ? null : JSON.parse(next);
      if (!isJsonValue(parsed)) throw new Error("Not JSON");
      setError(null);
      onChange(parsed);
    } catch {
      setError("Enter valid JSON.");
    }
  }

  return (
    <>
      <TextControl label={label} value={text} multiline disabled={disabled} mono onChange={edit} />
      {error === null ? null : <span className="form-error">{error}</span>}
    </>
  );
}

interface SingleProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly optional: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: string | null) => void;
}

export function SingleSelect({ label, value, options, optional, disabled, onChange }: SingleProps) {
  const known = value === "" || options.includes(value) ? options : [...options, value];
  const current = value === "" ? (optional ? NONE : null) : value;
  return (
    <Select
      value={current}
      disabled={disabled}
      placeholder="Choose"
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next === NONE ? null : next);
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue>
          {current === null ? "Choose" : current === NONE ? "None" : current}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {optional ? <SelectItem value={NONE}>None</SelectItem> : null}
        {known.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface MultiProps {
  readonly label: string;
  readonly value: readonly string[];
  readonly options: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (value: readonly string[]) => void;
}

export function MultiSelect({ label, value, options, disabled, onChange }: MultiProps) {
  const known = [...options, ...value.filter((entry) => !options.includes(entry))];
  return (
    <Select
      multiple
      value={[...value]}
      disabled={disabled}
      placeholder="None"
      onValueChange={(next) => {
        if (Array.isArray(next)) onChange(next.map(String));
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue>{value.length === 0 ? "None" : value.join(", ")}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {known.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function IssueList({ messages }: { readonly messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <ul className="form-issues" aria-label="Validation issues">
      {messages.map((message) => (
        <li key={message}>
          <Icon name="warning" size={14} />
          <span>{message}</span>
        </li>
      ))}
    </ul>
  );
}

interface ChoiceProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly disabled: boolean;
  readonly onChange: (value: T) => void;
}

export function Segmented<T extends string>(props: ChoiceProps<T>) {
  const { label, value, options, disabled, onChange } = props;
  return (
    <SegmentedControl
      aria-label={label}
      value={value}
      disabled={disabled}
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
