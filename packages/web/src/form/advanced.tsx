import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { FieldDescription, FieldLabel, Field as UiField } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Icon } from "../ui/primitives";
import { IDENTIFIER_PATTERN } from "./field-model";
import { useReportProblem } from "./problem-report";

const ID_PATTERN = new RegExp(IDENTIFIER_PATTERN);

export const seesFirstProblem = (problem: boolean, opened: boolean): boolean => problem && !opened;

export const opensOnProblem = (problem: boolean, open: boolean, opened: boolean): boolean =>
  seesFirstProblem(problem, opened) && !open;

export interface AdvancedState {
  readonly open: boolean;
  readonly set: (open: boolean) => void;
  readonly autoOpened: boolean;
  readonly markAutoOpened: () => void;
}

export function useAutoOpen(problem: boolean, state: AdvancedState): void {
  const { open, autoOpened } = state;
  const actions = useRef(state);
  useEffect(() => {
    actions.current = state;
  });
  useEffect(() => {
    if (!seesFirstProblem(problem, autoOpened)) return;
    actions.current.markAutoOpened();
    if (opensOnProblem(problem, open, autoOpened)) actions.current.set(true);
  }, [problem, open, autoOpened]);
}

export function useAdvancedState(shared: AdvancedState | undefined): AdvancedState {
  const [open, set] = useState(false);
  const [autoOpened, setAuto] = useState(false);
  return shared ?? { open, set, autoOpened, markAutoOpened: () => setAuto(true) };
}

interface PanelProps {
  readonly state: AdvancedState;
  readonly children: ReactNode;
}

export function AdvancedPanel({ state, children }: PanelProps) {
  return (
    <Collapsible className="form-advanced" open={state.open} onOpenChange={state.set}>
      <CollapsibleTrigger>
        <span>Advanced</span>
        <Icon name="chevronRight" size={14} />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="form-fields">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

interface IdFieldProps {
  readonly id: string;
  readonly taken: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onRename: (id: string) => void;
}

export function IdField({ id, taken, disabled, onRename }: IdFieldProps) {
  const [text, setText] = useState(id);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  useReportProblem("id", error);

  function commit() {
    if (text === id) return setError(null);
    if (!ID_PATTERN.test(text))
      return setError("Start with a letter. Use letters, digits, - or _.");
    if (taken.has(text)) return setError("Another node uses this id.");
    setError(null);
    onRename(text);
  }

  return (
    <UiField invalid={error !== null}>
      <FieldLabel>Reference id</FieldLabel>
      <Input
        aria-label="Reference id"
        className="mono"
        value={text}
        disabled={disabled}
        spellCheck={false}
        {...(error === null ? {} : { "aria-invalid": true, "aria-describedby": errorId })}
        onValueChange={setText}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <FieldDescription>Templates use this id to refer to the node.</FieldDescription>
      {error === null ? null : (
        <span className="form-error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </UiField>
  );
}
