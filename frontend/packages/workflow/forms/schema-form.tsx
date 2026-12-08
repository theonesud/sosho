import {
  Field,
  NumberField,
  SelectField,
  SwitchField,
  TextField,
} from "../../../shell/ui/controls";
import { isJsonObject, type JsonValue } from "../model/schema/json";
import { valueTypeSchema } from "../model/schema/workflow";
import { TEXT } from "../model/value-type";
import { TypeEditor } from "./type-editor";

type Json = { readonly [key: string]: JsonValue };

interface Props {
  readonly schema: Json;
  readonly value: Json;
  readonly onChange: (value: Json) => void;
}

function resolve(schema: JsonValue | undefined, defs: Json): Json {
  if (!isJsonObject(schema)) return {};
  const ref = schema.$ref;
  if (typeof ref === "string") {
    const found = defs[ref.split("/").pop() ?? ""];
    return isJsonObject(found) ? { ...found, $ref: ref } : schema;
  }
  return schema;
}

function label(name: string, spec: Json): string {
  const text = typeof spec.title === "string" ? spec.title : name.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Control({
  name,
  spec,
  value,
  onChange,
}: {
  readonly name: string;
  readonly spec: Json;
  readonly value: JsonValue | undefined;
  readonly onChange: (value: JsonValue) => void;
}) {
  const title = label(name, spec);
  if (typeof spec.$ref === "string" && spec.$ref.endsWith("/ValueType")) {
    const parsed = valueTypeSchema.safeParse(value);
    return (
      <TypeEditor
        type={parsed.success ? parsed.data : TEXT}
        label={title}
        onChange={(type) => onChange(JSON.parse(JSON.stringify(type)))}
      />
    );
  }
  if (Array.isArray(spec.enum)) {
    const options = spec.enum.filter((entry): entry is string => typeof entry === "string");
    return (
      <SelectField
        label={title}
        value={typeof value === "string" ? value : null}
        options={options.map((entry) => ({ value: entry, label: entry.replaceAll("_", "/") }))}
        onChange={onChange}
      />
    );
  }
  if (spec.type === "integer" || spec.type === "number") {
    return (
      <NumberField
        label={title}
        value={typeof value === "number" ? value : null}
        integer={spec.type === "integer"}
        {...(typeof spec.minimum === "number" ? { min: spec.minimum } : {})}
        {...(typeof spec.maximum === "number" ? { max: spec.maximum } : {})}
        onChange={(next) => next !== null && onChange(next)}
      />
    );
  }
  if (spec.type === "boolean") {
    return <SwitchField label={title} checked={value === true} onChange={onChange} />;
  }
  return (
    <TextField label={title} value={typeof value === "string" ? value : ""} onChange={onChange} />
  );
}

export function SchemaForm({ schema, value, onChange }: Props) {
  const defs = isJsonObject(schema.$defs) ? schema.$defs : {};
  const properties = isJsonObject(schema.properties) ? schema.properties : {};
  return (
    <>
      {Object.entries(properties).map(([name, raw]) => {
        const spec = resolve(raw, defs);
        return (
          <Field
            key={name}
            label={label(name, spec)}
            {...(spec.default === undefined
              ? {}
              : { hint: `Default: ${JSON.stringify(spec.default)}` })}
          >
            <Control
              name={name}
              spec={spec}
              value={value[name]}
              onChange={(next) => onChange({ ...value, [name]: next })}
            />
          </Field>
        );
      })}
    </>
  );
}
