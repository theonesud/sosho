import { Button } from "@ui-sdk/react/button";
import { FieldDescription, FieldLabel, Field as UiField } from "@ui-sdk/react/field";
import { useId, useMemo, useState } from "react";
import type { Catalog, Issue, JsonObject, JsonValue, Node, WorkflowSummary } from "../api/schema";
import { isJsonObject, isNode } from "../api/schema";
import { Icon } from "../ui/primitives";
import {
  AdvancedPanel,
  type AdvancedState,
  IdField,
  useAdvancedState,
  useAutoOpen,
} from "./advanced";
import {
  IssueList,
  JsonControl,
  MultiSelect,
  NumberControl,
  SingleSelect,
  SwitchControl,
  TextControl,
} from "./controls";
import {
  choicesFor,
  type Field,
  fieldValue,
  numberBounds,
  numberEdit,
  setKey,
} from "./field-model";
import { clientProblems, fieldIssue, placeProblems } from "./field-rules";
import { seedNext } from "./field-seed";
import { toObject, visibleFields } from "./node-problems";
import {
  choiceOverride,
  latestVersionOf,
  placeholderFor,
  pruneForRole,
  rejectedProblems,
  resetHumanDefault,
  TEMPLATE_KEYS,
  type TemplateRef,
  UNIT_KEYS,
  workflowLabel,
} from "./node-rules";
import { ProblemReport, ProblemScope, type ProblemSink } from "./problem-report";
import { VersionControl } from "./version-field";

interface NodeFormProps {
  readonly node: Node;
  readonly schema: JsonObject;
  readonly catalog: Catalog | null;
  readonly taken: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly workflows?: readonly WorkflowSummary[];
  readonly refs?: readonly TemplateRef[];
  readonly issues?: readonly Issue[];
  readonly sink?: ProblemSink;
  readonly advanced?: AdvancedState;
  readonly onChange: (node: Node) => void;
}

function ProblemReports({ rejected }: { readonly rejected: JsonObject | null }) {
  const refused = rejected === null ? [] : [...rejectedProblems(rejected)];
  return (
    <>
      {refused.map(([key, message]) => (
        <ProblemReport key={`draft.${key}`} path={`draft.${key}`} message={message} />
      ))}
    </>
  );
}

function useDraft(node: Node, onChange: (node: Node) => void) {
  const saved = useMemo(() => toObject(node), [node]);
  const [refusal, setRefusal] = useState<{ node: Node; value: JsonObject } | null>(null);
  const rejected = refusal !== null && refusal.node === node ? refusal.value : null;
  const change = (next: JsonObject) => {
    if (isNode(next)) onChange(next);
    else setRefusal({ node, value: next });
  };
  return { draft: rejected ?? saved, rejected, change };
}

export function NodeForm(props: NodeFormProps) {
  const { node, schema, catalog, taken, disabled, sink } = props;
  const { draft, rejected, change } = useDraft(node, props.onChange);
  const state = useAdvancedState(props.advanced);
  const { main, advanced, all } = useMemo(
    () => visibleFields(schema, draft, catalog),
    [schema, draft, catalog],
  );
  const { problems, loose } = placeProblems(all, props.issues ?? [], rejected);
  const found = clientProblems(all, draft);
  useAutoOpen(
    advanced.some((entry) => problemAt(entry.key, problems, found)),
    state,
  );
  const env: FormEnv = {
    catalog,
    disabled,
    workflows: props.workflows ?? [],
    draft,
    refs: props.refs ?? [],
  };
  const scope = useMemo(
    () => (sink === undefined ? null : { nodeId: node.id, sink }),
    [node.id, sink],
  );
  const form = (
    <div className="form">
      <ProblemReports rejected={rejected} />
      <IssueList messages={loose} />
      <FieldList
        fields={main}
        value={draft}
        env={env}
        path=""
        problems={problems}
        onChange={change}
      />
      <AdvancedPanel state={state}>
        <IdField
          key={`${node.id}:${sink?.epoch ?? 0}`}
          id={node.id}
          taken={taken}
          disabled={disabled}
          onRename={(id) => change({ ...draft, id })}
        />
        <FieldList
          fields={advanced}
          value={draft}
          env={env}
          path=""
          problems={problems}
          onChange={change}
        />
      </AdvancedPanel>
    </div>
  );
  return scope === null ? form : <ProblemScope value={scope}>{form}</ProblemScope>;
}

function problemAt(
  key: string,
  server: ReadonlyMap<string, string>,
  found: ReadonlyMap<string, string>,
): boolean {
  if (server.has(key)) return true;
  return [...found.keys()].some((path) => path === key || path.startsWith(`${key}.`));
}

interface FormEnv {
  readonly catalog: Catalog | null;
  readonly disabled: boolean;
  readonly workflows: readonly WorkflowSummary[];
  readonly draft: JsonObject;
  readonly refs: readonly TemplateRef[];
}

interface FieldViewProps {
  readonly field: Field;
  readonly path: string;
  readonly errorId?: string | undefined;
  readonly invalid?: boolean | undefined;
  readonly value: JsonValue | undefined;
  readonly env: FormEnv;
  readonly problem?: string | undefined;
  readonly onChange: (value: JsonValue | undefined) => void;
}

const asText = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
const asStrings = (value: JsonValue | undefined): readonly string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];

const isWorkflowKey = (key: string): boolean =>
  key === "workflow_id" || key === "source_workflow_id";

const workflowText = (id: string, workflows: readonly WorkflowSummary[]): string =>
  workflows.length === 0 ? "Workflow" : workflowLabel(id, workflows);

function StringControl(props: FieldViewProps) {
  const { field, value, env, onChange } = props;
  if (field.type !== "string" && field.type !== "enum") return null;
  const choices =
    choiceOverride(field.key, env.draft, env.catalog) ??
    choicesFor(field.key, env.catalog, env.workflows);
  const pending = isWorkflowKey(field.key) && env.workflows.length === 0;
  const options = choices ?? (field.type === "enum" ? field.options : pending ? [] : null);
  if (options) {
    return (
      <SingleSelect
        label={field.label}
        value={asText(value)}
        options={options}
        optional={!field.required}
        emptyLabel={isWorkflowKey(field.key) ? "Choose a workflow" : undefined}
        disabled={env.disabled}
        describedBy={props.invalid ? props.errorId : undefined}
        invalid={props.invalid}
        labelOf={isWorkflowKey(field.key) ? (id) => workflowText(id, env.workflows) : undefined}
        onChange={onChange}
      />
    );
  }
  return (
    <TextControl
      label={field.label}
      value={asText(value)}
      multiline={field.type === "string" && field.multiline}
      mono={field.key === "cron"}
      disabled={env.disabled}
      refs={TEMPLATE_KEYS.has(field.key) ? env.refs : undefined}
      invalid={props.invalid}
      describedBy={props.invalid ? props.errorId : undefined}
      onChange={onChange}
    />
  );
}

function Control(props: FieldViewProps) {
  const { field, value, env, onChange } = props;
  const { disabled } = env;
  switch (field.type) {
    case "string":
    case "enum":
      return <StringControl {...props} />;
    case "number":
      return <NumberField {...props} />;
    case "boolean":
      return (
        <SwitchControl
          label={field.label}
          checked={value === true}
          disabled={disabled}
          onChange={onChange}
        />
      );
    case "json":
      return (
        <JsonControl
          label={field.label}
          path={props.path}
          value={value}
          disabled={disabled}
          refs={TEMPLATE_KEYS.has(field.key) ? env.refs : undefined}
          onChange={onChange}
        />
      );
    case "array":
      return <ArrayControl {...props} />;
    case "object":
      return (
        <FieldList
          fields={field.fields}
          value={isJsonObject(value) ? value : {}}
          env={env}
          path={props.path}
          onChange={onChange}
        />
      );
    case "const":
      return null;
  }
}

function NumberField(props: FieldViewProps) {
  const { field, value, env, onChange } = props;
  if (field.type !== "number") return null;
  const bounds = numberBounds(field);
  const { workflow_id: workflowId } = env.draft;
  if (field.key === "version" && typeof workflowId === "string" && workflowId !== "") {
    return (
      <VersionControl
        key={workflowId}
        label={field.label}
        workflowId={workflowId}
        value={typeof value === "number" ? value : null}
        disabled={env.disabled}
        onChange={onChange}
      />
    );
  }
  return (
    <NumberControl
      label={field.label}
      value={typeof value === "number" ? value : null}
      integer={field.integer}
      min={bounds.min}
      max={bounds.max}
      invalid={props.invalid}
      describedBy={props.invalid ? props.errorId : undefined}
      disabled={env.disabled}
      placeholder={placeholderFor(field.key, env.draft, env.catalog)}
      unit={UNIT_KEYS.has(field.key) ? "seconds" : undefined}
      onChange={(next) => onChange(numberEdit(next))}
    />
  );
}

function ArrayControl(props: FieldViewProps) {
  const { field, value, env, onChange } = props;
  if (field.type !== "array") return null;
  const { item } = field;
  const choices =
    choicesFor(field.key, env.catalog, env.workflows) ??
    (item.type === "enum" ? item.options : null);
  if (choices && item.type !== "object") {
    return (
      <MultiSelect
        label={field.label}
        value={asStrings(value)}
        options={choices}
        disabled={env.disabled}
        onChange={onChange}
      />
    );
  }
  const items: readonly JsonValue[] = Array.isArray(value) ? value : [];
  return (
    <div className="form-list">
      {items.map((entry, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: list items have no id
        <div className="form-list-item" key={index}>
          <FieldView
            field={{ ...item, label: `${field.label} ${index + 1}` }}
            path={`${props.path}.${index}`}
            value={entry}
            env={env}
            onChange={(next) =>
              onChange(items.map((old, at) => (at === index ? (next ?? null) : old)))
            }
          />
          <Button
            data-variant="ghost"
            aria-label={`Remove ${field.label} ${index + 1}`}
            disabled={env.disabled}
            onClick={() => onChange(items.filter((_, at) => at !== index))}
          >
            <Icon name="x" />
          </Button>
        </div>
      ))}
      <Button
        data-variant="secondary"
        disabled={env.disabled}
        onClick={() => onChange([...items, seedNext({ ...item, required: true }, items) ?? null])}
      >
        <Icon name="plus" />
        Add {field.label.toLowerCase()}
      </Button>
    </div>
  );
}

function FieldView(props: FieldViewProps) {
  const { field } = props;
  const errorId = useId();
  if (field.type === "const") return null;
  const hint = field.description;
  const grouped = field.type === "object" || field.type === "array";
  if (field.type === "boolean") {
    return (
      <UiField className="form-row">
        <FieldLabel>{field.label}</FieldLabel>
        <Control {...props} />
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      </UiField>
    );
  }
  const problem = fieldIssue(field, props.value, props.env.draft) ?? props.problem ?? null;
  const invalid = problem !== null;
  return (
    <UiField className={grouped ? "form-group" : ""} {...(invalid ? { invalid: true } : {})}>
      <FieldLabel>{field.label}</FieldLabel>
      <Control {...props} errorId={errorId} invalid={invalid} />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      {problem === null ? null : (
        <span className="form-error" id={errorId}>
          {problem}
        </span>
      )}
    </UiField>
  );
}

interface FieldListProps {
  readonly fields: readonly Field[];
  readonly value: JsonObject;
  readonly env: FormEnv;
  readonly path: string;
  readonly problems?: ReadonlyMap<string, string>;
  readonly onChange: (value: JsonObject) => void;
}

const joinPath = (prefix: string, key: string): string =>
  prefix === "" ? key : `${prefix}.${key}`;

function FieldList({ fields, value, env, path, problems, onChange }: FieldListProps) {
  return (
    <div className="form-fields">
      {fields.map((field) => (
        <FieldView
          key={field.key}
          field={field}
          path={joinPath(path, field.key)}
          value={fieldValue(field, value)}
          env={env}
          problem={problems?.get(field.key)}
          onChange={(next) => onChange(reconcile(setKey(value, field, next), field, next, env))}
        />
      ))}
    </div>
  );
}

function reconcile(
  out: JsonObject,
  field: Field,
  next: JsonValue | undefined,
  env: FormEnv,
): JsonObject {
  const pinned = out.kind === "map" || out.kind === "subworkflow";
  if (field.key === "workflow_id" && pinned && typeof next === "string") {
    return { ...out, version: latestVersionOf(next, env.workflows) };
  }
  if (field.key === "role") return pruneForRole(out, env.catalog);
  if (field.key === "actions") return resetHumanDefault(out);
  return out;
}
