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
import { useEffect, useId, useRef, useState } from "react";
import type { JsonValue } from "../api/schema";
import { isJsonValue } from "../api/schema";
import { Icon } from "../ui/primitives";
import { insertAt, insertJson, type TemplateRef } from "./node-rules";
import { useProblemEpoch, useReportProblem } from "./problem-report";
import { TemplateInsert } from "./template-help";

export const NONE = "__none__";

interface TextProps {
  readonly label: string;
  readonly value: string;
  readonly multiline: boolean;
  readonly disabled: boolean;
  readonly mono?: boolean;
  readonly placeholder?: string | undefined;
  readonly refs?: readonly TemplateRef[] | undefined;
  readonly json?: boolean | undefined;
  readonly invalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
  readonly onChange: (value: string) => void;
}

function caretOf(box: HTMLElement | null): number | null {
  const field = box?.querySelector("textarea, input");
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    return field.selectionStart;
  }
  return null;
}

export function TextControl(props: TextProps) {
  const { label, value, multiline, disabled, mono, placeholder, refs, json, onChange } = props;
  const box = useRef<HTMLDivElement>(null);
  const common = {
    "aria-label": label,
    ...(props.invalid ? { "aria-invalid": true } : {}),
    ...(props.describedBy === undefined ? {} : { "aria-describedby": props.describedBy }),
    value,
    disabled,
    spellCheck: false,
    ...(placeholder === undefined ? {} : { placeholder }),
    onValueChange: (next: string) => onChange(next),
  };
  const className = mono ? "mono" : "";
  const control = multiline ? (
    <Textarea {...common} rows={4} autoResize className={className} />
  ) : (
    <Input {...common} autoComplete="off" className={className} />
  );
  if (refs === undefined || refs.length === 0) return control;
  return (
    <div ref={box}>
      {control}
      <TemplateInsert
        label={label}
        refs={refs}
        disabled={disabled}
        onInsert={(text) =>
          onChange((json ? insertJson : insertAt)(value, text, caretOf(box.current)))
        }
      />
    </div>
  );
}

interface NumberProps {
  readonly label: string;
  readonly value: number | null;
  readonly integer: boolean;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly disabled: boolean;
  readonly placeholder?: string | undefined;
  readonly unit?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
  readonly onChange: (value: number | null) => void;
}

export function NumberControl({
  label,
  value,
  integer,
  min,
  max,
  disabled,
  placeholder,
  unit,
  invalid,
  describedBy,
  onChange,
}: NumberProps) {
  const field = (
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
        <NumberInputControl
          aria-label={label}
          {...(invalid ? { "aria-invalid": true } : {})}
          {...(describedBy === undefined ? {} : { "aria-describedby": describedBy })}
          {...(placeholder === undefined ? {} : { placeholder })}
        />
        <NumberInputIncrement aria-label={`Increase ${label}`} />
      </NumberInputGroup>
    </NumberInput>
  );
  if (unit === undefined) return field;
  return (
    <div className="form-with-unit">
      {field}
      <span className="form-unit">{unit}</span>
    </div>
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
  readonly path: string;
  readonly value: JsonValue | undefined;
  readonly disabled: boolean;
  readonly refs?: readonly TemplateRef[] | undefined;
  readonly onChange: (value: JsonValue) => void;
}

const stringify = (value: JsonValue | undefined): string =>
  value === undefined || value === null ? "" : JSON.stringify(value, null, 2);

export function parseJson(text: string): JsonValue | undefined {
  try {
    const parsed: unknown = text.trim() === "" ? null : JSON.parse(text);
    return isJsonValue(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function JsonControl({ label, path, value, disabled, refs, onChange }: JsonProps) {
  const [text, setText] = useState(() => stringify(value));
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const epoch = useProblemEpoch();
  const seen = useRef({ value: stringify(value), epoch });
  const latest = useRef({ text, error });
  latest.current = { text, error };
  useReportProblem(`${path}#json`, error);
  useEffect(() => {
    const now = stringify(value);
    const reloaded = seen.current.epoch !== epoch;
    if (!reloaded && seen.current.value === now) return;
    seen.current = { value: now, epoch };
    const shown = stringify(parseJson(latest.current.text));
    if (reloaded || latest.current.error !== null || shown !== now) {
      setText(now);
      setError(null);
    }
  }, [value, epoch]);

  function edit(next: string) {
    setText(next);
    const parsed = parseJson(next);
    setError(parsed === undefined ? "Enter valid JSON." : null);
    if (parsed !== undefined) onChange(parsed);
  }

  return (
    <>
      <TextControl
        label={label}
        value={text}
        multiline
        disabled={disabled}
        mono
        refs={refs}
        json
        invalid={error !== null}
        describedBy={error === null ? undefined : errorId}
        onChange={edit}
      />
      {error === null ? null : (
        <span className="form-error" id={errorId}>
          {error}
        </span>
      )}
    </>
  );
}

interface SingleProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly optional: boolean;
  readonly disabled: boolean;
  readonly labelOf?: ((value: string) => string) | undefined;
  readonly describedBy?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly emptyLabel?: string | undefined;
  readonly onChange: (value: string | null) => void;
}

export function SingleSelect(props: SingleProps) {
  const { label, value, options, optional, disabled, labelOf = (text) => text, onChange } = props;
  const known = value === "" || options.includes(value) ? options : [...options, value];
  const current = value === "" ? (optional ? NONE : null) : value;
  const empty = optional ? "None" : (props.emptyLabel ?? "Choose one");
  return (
    <Select
      value={current}
      disabled={disabled}
      placeholder={empty}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next === NONE ? null : next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        aria-describedby={props.describedBy}
        {...(props.invalid ? { "aria-invalid": true } : {})}
      >
        <SelectValue>{current === null || current === NONE ? empty : labelOf(current)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {optional ? <SelectItem value={NONE}>None</SelectItem> : null}
        {known.map((option) => (
          <SelectItem key={option} value={option}>
            {labelOf(option)}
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

export function IssueList({
  messages,
  tone = "error",
}: {
  readonly messages: readonly string[];
  readonly tone?: "error" | "warning";
}) {
  if (messages.length === 0) return null;
  return (
    <ul
      className="form-issues"
      data-tone={tone}
      aria-label={tone === "warning" ? "Validation warnings" : "Validation issues"}
    >
      {messages.map((message, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two issues can share the same text
        <li key={`${at}:${message}`}>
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
