import type { JsonValue } from "../model/schema/json";
import { typeLabel } from "../model/value-type";
import type { FormField, FormValues } from "./forms";
import { ValueField } from "./value-field";

interface Props {
  readonly fields: readonly FormField[];
  readonly values: FormValues;
  readonly problems: ReadonlyMap<string, readonly string[]>;
  readonly required?: ReadonlySet<string>;
  readonly onChange: (name: string, value: JsonValue | undefined) => void;
}

export function TypedForm({ fields, values, problems, required, onChange }: Props) {
  return (
    <div className="typed-form">
      {fields.map((field) => {
        const issues = problems.get(field.name);
        return (
          <div className="field" key={field.name} data-invalid={issues ? "" : undefined}>
            <span className="field-label">
              {field.name}
              <span className="field-type">{typeLabel(field.type)}</span>
              {required?.has(field.name) ? <span className="field-required">required</span> : null}
            </span>
            <ValueField
              type={field.type}
              value={values[field.name]}
              label={field.name}
              multiline={field.type.kind === "text"}
              onChange={(next) => onChange(field.name, next)}
            />
            {issues?.map((message) => (
              <span className="field-problem" key={message} role="alert">
                {message}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
