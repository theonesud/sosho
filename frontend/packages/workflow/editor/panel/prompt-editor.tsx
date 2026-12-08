import { Textarea } from "@ui-sdk/react/textarea";
import { useEffect, useRef } from "react";
import type { FieldProblem } from "../../model/problems";
import { insertAtCursor } from "./agent-logic";

interface Props {
  readonly label: string;
  readonly value: string;
  readonly insertable?: readonly string[];
  readonly missing?: readonly string[];
  readonly problem?: FieldProblem | null;
  readonly onChange: (value: string) => void;
}

export function PromptEditor({
  label,
  value,
  insertable = [],
  missing = [],
  problem = null,
  onChange,
}: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<number | null>(null);
  useEffect(() => {
    if (cursor.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });
  const insert = (name: string) => {
    const el = area.current;
    const at = insertAtCursor(
      value,
      el?.selectionStart ?? value.length,
      el?.selectionEnd ?? value.length,
      name,
    );
    cursor.current = at.cursor;
    onChange(at.text);
  };
  return (
    <div className="field" data-severity={problem ? problem.severity : undefined}>
      <Textarea
        ref={area}
        aria-label={label}
        value={value}
        rows={4}
        autoResize
        spellCheck={false}
        onValueChange={onChange}
      />
      {insertable.length === 0 ? null : (
        <div className="prompt-insert">
          <span className="field-hint">Insert</span>
          {insertable.map((name) => (
            <button type="button" className="chip-insert" key={name} onClick={() => insert(name)}>
              {`{${name}}`}
            </button>
          ))}
        </div>
      )}
      {missing.length === 0 ? null : (
        <div className="prompt-insert">
          {missing.map((name) => (
            <span className="chip-missing" key={name}>
              {`{${name}}`} not connected
            </span>
          ))}
        </div>
      )}
      {problem ? (
        <span className="field-problem" role="alert">
          {problem.message}
        </span>
      ) : null}
    </div>
  );
}
