import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { FieldDescription, FieldError, FieldLabel, Field as UiField } from "@ui-sdk/react/field";
import { Input, InputGroup } from "@ui-sdk/react/input";
import {
  Select,
  SelectContent,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { ComponentType } from "react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { regenerateWebhookToken } from "../api/client";
import type {
  Issue,
  Node,
  NodeKind,
  TriggerNode,
  TriggerWebhook,
  WorkflowSummary,
} from "../api/schema";
import type { EditApi, TriggerApi } from "../canvas/canvas";
import { workflowDisplayName } from "../display";
import { messageOf } from "../message-of";
import { parseRunInput } from "../run/run-state";
import { TriggerRunInput } from "../run/run-views";
import { type Notify, useNote } from "../ui/note";
import { CopyButton, IconTip } from "../ui/primitives";
import { Segmented, SingleSelect } from "./controls";
import { workflowLabel } from "./node-rules";
import { ProblemScope, useReportProblem } from "./problem-report";
import {
  browserZone,
  createTypeaheadBuffer,
  cronFromEngine,
  cronPreview,
  cronToEngine,
  curlCommand,
  defaultName,
  followerStatus,
  formatNextFire,
  isSampleInput,
  maskToken,
  renameTrigger,
  STATUS_OPTIONS,
  sampleInput,
  scheduleStatus,
  setTriggerField,
  statusPhrase,
  switchMode,
  TRIGGER_MODES,
  type TriggerMode,
  type TriggerSpec,
  toTrigger,
  triggerIssueView,
  triggerMessages,
  triggerMode,
  zoneTypeahead,
} from "./trigger-model";

interface KindBodyProps {
  readonly node: Node;
  readonly issues: readonly Issue[];
  readonly edit: EditApi;
}

interface KindForm {
  readonly Body: ComponentType<KindBodyProps>;
  readonly messages: (node: Node, issues: readonly Issue[]) => readonly string[];
}

const triggerForm: KindForm = {
  Body: TriggerBody,
  messages: (node, issues) => (node.kind === "trigger" ? triggerMessages(node, issues) : []),
};

const KIND_FORMS: Partial<Record<NodeKind, KindForm>> = { trigger: triggerForm };

export const kindFormOf = (kind: NodeKind): KindForm | undefined => KIND_FORMS[kind];

const INPUT_NOTES: Readonly<Record<TriggerMode, string>> = {
  manual: "JSON object sent as the run input.",
  cron: "A test run starts with this input.",
  webhook: "The webhook body becomes this input.",
  workflow_finished: "A test run starts with this input. It mimics the source run.",
};

function inputKeys(text: string): readonly string[] {
  const parsed = parseRunInput(text);
  return parsed.ok ? Object.keys(parsed.value) : [];
}

interface ModeFieldsProps {
  readonly spec: TriggerSpec;
  readonly view: ReturnType<typeof triggerIssueView>;
  readonly disabled: boolean;
  readonly edit: KindBodyProps["edit"];
  readonly apply: (next: TriggerSpec) => void;
}

function CronFields({ spec, view, disabled, edit, apply }: ModeFieldsProps) {
  return (
    <>
      <CronField
        value={spec.cron ?? ""}
        zone={spec.cron_timezone ?? browserZone()}
        disabled={disabled}
        error={view.fields.cron}
        onChange={(cron) => apply(setTriggerField(spec, "cron", cron))}
      />
      <ZoneField
        value={spec.cron_timezone ?? browserZone()}
        disabled={disabled}
        error={view.fields.cron_timezone}
        onChange={(zone) => apply(setTriggerField(spec, "cron_timezone", zone))}
      />
      <NextRun triggers={edit.triggers} spec={spec} />
    </>
  );
}

function FinishedFields({ spec, view, disabled, edit, apply }: ModeFieldsProps) {
  return (
    <>
      <SourceField
        value={spec.source_workflow_id ?? null}
        workflows={edit.workflows}
        currentId={edit.workflowId}
        disabled={disabled}
        error={view.fields.source_workflow_id}
        onChange={(id) => apply(setTriggerField(spec, "source_workflow_id", id))}
      />
      <Row field="on_status" label="On status" error={view.fields.on_status}>
        <Segmented
          label="On status"
          value={spec.on_status ?? "succeeded"}
          options={STATUS_OPTIONS}
          disabled={disabled}
          onChange={(status) => apply({ ...spec, on_status: status })}
        />
      </Row>
      <FollowerLine triggers={edit.triggers} workflows={edit.workflows} spec={spec} />
    </>
  );
}

function TriggerForm({ node, issues, edit }: KindBodyProps & { readonly node: TriggerNode }) {
  const spec: TriggerSpec = node;
  const mode = triggerMode(spec);
  const view = triggerIssueView(spec, issues);
  const disabled = !edit.editable;
  const apply = (next: TriggerSpec) => edit.updateNode(node.id, toTrigger(next));

  const needsZone = mode === "cron" && !spec.cron_timezone && !disabled;
  // biome-ignore lint/correctness/useExhaustiveDependencies: fill the zone once when it is missing
  useEffect(() => {
    if (needsZone) apply(setTriggerField(spec, "cron_timezone", browserZone()));
  }, [needsZone]);

  function onMode(next: TriggerMode) {
    apply(switchMode(spec, next));
    if (isSampleInput(edit.runInput.text)) edit.runInput.onChange(sampleInput(next));
  }

  const fieldsProps: ModeFieldsProps = { spec, view, disabled, edit, apply };

  return (
    <div className="form">
      <Row field="name" label="Name" error={view.fields.name}>
        <Input
          aria-label="Name"
          value={spec.name ?? ""}
          placeholder={defaultName(mode)}
          disabled={disabled}
          autoComplete="off"
          onValueChange={(next) => apply(renameTrigger(spec, next))}
        />
      </Row>
      <Row field="mode" label="Mode" required error={view.fields.mode}>
        <Segmented
          label="Mode"
          value={mode}
          options={TRIGGER_MODES}
          disabled={disabled}
          onChange={onMode}
        />
      </Row>
      {mode === "cron" ? <CronFields {...fieldsProps} /> : null}
      {mode === "webhook" ? <WebhookField nodeId={node.id} edit={edit} /> : null}
      {mode === "workflow_finished" ? <FinishedFields {...fieldsProps} /> : null}
      {mode === "manual" ? null : <TriggerLoadError triggers={edit.triggers} />}
      <TriggerRunInput input={edit.runInput} note={INPUT_NOTES[mode]} disabled={disabled} />
      <OutputHint keys={inputKeys(edit.runInput.text)} />
    </div>
  );
}

function TriggerBody(props: KindBodyProps) {
  const { node, edit } = props;
  const scope = useMemo(() => ({ nodeId: node.id, sink: edit.problems }), [node.id, edit.problems]);
  if (node.kind !== "trigger") return null;
  return (
    <ProblemScope value={scope}>
      <TriggerForm {...props} node={node} />
    </ProblemScope>
  );
}

interface RowProps {
  readonly field: string;
  readonly label: string;
  readonly required?: boolean;
  readonly error: string | undefined;
  readonly hint?: ReactNode;
  readonly children: ReactNode;
}

export function Row({ field, label, required, error, hint, children }: RowProps) {
  useReportProblem(`trigger.${field}`, error ?? null);
  return (
    <UiField {...(error === undefined ? {} : { invalid: true })}>
      <FieldLabel>
        {label}
        {required ? " *" : ""}
      </FieldLabel>
      {children}
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      {error === undefined ? null : <FieldError match>{error}</FieldError>}
    </UiField>
  );
}

interface CronProps {
  readonly value: string;
  readonly zone: string;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (engine: string) => void;
}

function CronField({ value, zone, disabled, error, onChange }: CronProps) {
  const [text, setText] = useState(() => cronFromEngine(value).text);
  useEffect(() => {
    setText((current) => (cronToEngine(current) === value ? current : cronFromEngine(value).text));
  }, [value]);
  const seconds = cronFromEngine(value).seconds;
  const preview = cronPreview(text, zone);
  const hint = (
    <>
      {seconds ? "Six fields: second, minute, hour, day, month, weekday. " : null}
      {preview ?? "Five fields: minute, hour, day, month, weekday."}
    </>
  );
  return (
    <Row field="cron" label="Cron" required error={error} hint={hint}>
      <Input
        aria-label="Cron"
        className="mono"
        value={text}
        disabled={disabled}
        placeholder="0 9 * * *"
        spellCheck={false}
        autoComplete="off"
        onValueChange={(next) => {
          setText(next);
          onChange(cronToEngine(next));
        }}
      />
    </Row>
  );
}

interface ZoneOption {
  readonly value: string;
  readonly label: string;
}

function offsetLabel(zone: string, at: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    }).formatToParts(at);
    const raw = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    return raw === "GMT" ? "UTC+0" : raw.replace("GMT", "UTC");
  } catch {
    return "";
  }
}

function zoneOptions(): ZoneOption[] {
  const supported = Intl.supportedValuesOf("timeZone");
  const zones = supported.includes("UTC") ? supported : ["UTC", ...supported];
  const now = new Date();
  return zones.map((zone) => {
    const offset = offsetLabel(zone, now);
    return { value: zone, label: offset === "" ? zone : `${zone} (${offset})` };
  });
}

function useMarkedRow(
  marked: string | null,
  values: readonly string[],
  list: { readonly current: HTMLElement | null },
) {
  useEffect(() => {
    const at = marked === null ? -1 : values.indexOf(marked);
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-slot="select-item"]');
    const row = rows?.[at];
    if (row === undefined) return;
    row.setAttribute("data-zone-marked", "");
    row.scrollIntoView({ block: "nearest" });
    return () => row.removeAttribute("data-zone-marked");
  }, [marked, values, list]);
}

interface ZoneProps {
  readonly value: string;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (zone: string) => void;
}

function ZoneField({ value, disabled, error, onChange }: ZoneProps) {
  const options = useMemo(zoneOptions, []);
  const buffer = useRef(createTypeaheadBuffer());
  const list = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [marked, setMarked] = useState<string | null>(null);
  const items = options.some((entry) => entry.value === value)
    ? options
    : [{ value, label: value }, ...options];
  const values = useMemo(() => items.map((entry) => entry.value), [items]);
  useMarkedRow(marked, values, list);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    list.current = event.currentTarget;
    if (event.key === "Enter" && marked !== null) {
      event.preventDefault();
      event.stopPropagation();
      onChange(marked);
      setMarked(null);
      setOpen(false);
      return;
    }
    const hit = zoneTypeahead(values, buffer.current, event);
    if (!hit.handled) return;
    event.preventDefault();
    event.stopPropagation();
    setMarked(hit.zone);
  }

  return (
    <Row field="cron_timezone" label="Time zone" error={error}>
      <Select
        items={items}
        value={value}
        disabled={disabled}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setMarked(null);
        }}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next);
        }}
      >
        <SelectTrigger aria-label="Time zone">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="zone-list" onKeyDownCapture={onKeyDown}>
          <SelectList />
        </SelectContent>
      </Select>
    </Row>
  );
}

interface SourceProps {
  readonly value: string | null;
  readonly workflows: readonly WorkflowSummary[];
  readonly currentId: string | null;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (id: string | null) => void;
}

function SourceField({ value, workflows, currentId, disabled, error, onChange }: SourceProps) {
  const others = workflows.filter((entry) => entry.id !== currentId);
  return (
    <Row field="source_workflow_id" label="Source workflow" required error={error}>
      <SingleSelect
        label="Source workflow"
        value={value ?? ""}
        options={others.map((entry) => entry.id)}
        optional={false}
        emptyLabel="Choose a workflow"
        disabled={disabled}
        labelOf={(id) => workflowLabel(id, workflows)}
        onChange={onChange}
      />
    </Row>
  );
}

function OutputHint({ keys }: { readonly keys: readonly string[] }) {
  const { note, tone, notify } = useNote();
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(`Copied ${text} to the clipboard.`);
    } catch {
      notify("Copy failed. The browser blocked clipboard access.", "danger");
    }
  }
  return (
    <div className="trigger-output">
      <span className="trigger-output-label">Output</span>
      {keys.length === 0 ? (
        <span className="muted">The output is the run input. Add keys to the test input.</span>
      ) : (
        <span className="trigger-output-keys">
          {keys.map((key) => {
            const text = `{{input.${key}}}`;
            return (
              <Button
                key={key}
                data-variant="ghost"
                className="mono trigger-output-key"
                aria-label={`Copy ${text}`}
                onClick={() => void copy(text)}
              >
                {text}
              </Button>
            );
          })}
        </span>
      )}
      {note === null ? null : (
        <span className="muted" role="status" data-tone={tone}>
          {note}
        </span>
      )}
    </div>
  );
}

const SAVE_WEBHOOK = "Save to create this webhook.";
const SAVE_SCHEDULE = "Save to schedule this trigger.";

async function copySecret(text: string, notify: Notify) {
  try {
    await navigator.clipboard.writeText(text);
    notify("Copied the curl command.");
  } catch {
    notify("Copy failed. The browser blocked clipboard access.", "danger");
  }
}

interface DetailsProps {
  readonly workflowId: string;
  readonly hook: TriggerWebhook;
  readonly refresh: () => void;
}

function RegenerateDialog({
  open,
  pending,
  onOpen,
  onConfirm,
}: {
  readonly open: boolean;
  readonly pending: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        if (pending) details.cancel();
        else if (details.returnValue === "confirm") {
          details.cancel();
          onConfirm();
        } else onOpen(false);
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <div data-slot="stack">
          <AlertDialogTitle>Regenerate token?</AlertDialogTitle>
          <AlertDialogDescription>The old token stops working at once.</AlertDialogDescription>
        </div>
        <div data-slot="row" className="wp-dialog-actions">
          <AlertDialogClose disabled={pending}>Cancel</AlertDialogClose>
          <AlertDialogClose data-variant="danger" value="confirm" disabled={pending}>
            {pending ? "Regenerating" : "Regenerate"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface TokenRowProps {
  readonly token: string;
  readonly onRegenerate: () => void;
}

function TokenRow({ token, onRegenerate }: TokenRowProps) {
  const [shown, setShown] = useState(false);
  return (
    <Row field="token" label="Token" error={undefined}>
      <div className="form-inline">
        <InputGroup className="token-group">
          <Input
            aria-label="Webhook token"
            className="mono"
            value={shown ? token : maskToken(token)}
            readOnly
          />
          <IconTip
            icon={shown ? "eyeOff" : "eye"}
            label={shown ? "Hide token" : "Show token"}
            pressed={shown}
            className="token-eye"
            onClick={() => setShown(!shown)}
          />
        </InputGroup>
        <CopyButton value={token} label="Copy webhook token" />
        <IconTip icon="keyRotate" label="Regenerate token" onClick={onRegenerate} />
      </div>
    </Row>
  );
}

function WebhookDetails({ workflowId, hook, refresh }: DetailsProps) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const { note, tone, notify } = useNote();

  async function regenerate() {
    setPending(true);
    try {
      await regenerateWebhookToken(workflowId, hook.node_id);
      refresh();
      setAsking(false);
    } catch (caught) {
      notify(`Regenerate failed. ${messageOf(caught)}`, "danger");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Row field="webhook_url" label="Webhook URL" error={undefined}>
        <div className="form-inline">
          <Input aria-label="Webhook URL" className="mono" value={hook.url} readOnly />
          <CopyButton value={hook.url} label="Copy webhook URL" />
          <IconTip
            icon="terminal"
            label="Copy curl command"
            onClick={() => void copySecret(curlCommand(hook.url, hook.token), notify)}
          />
        </div>
      </Row>
      <TokenRow key={hook.token} token={hook.token} onRegenerate={() => setAsking(true)} />
      {note === null ? null : (
        <span className="muted" role="status" data-tone={tone}>
          {note}
        </span>
      )}
      <RegenerateDialog
        open={asking}
        pending={pending}
        onOpen={setAsking}
        onConfirm={() => void regenerate()}
      />
    </>
  );
}

function WebhookField({ nodeId, edit }: { readonly nodeId: string; readonly edit: EditApi }) {
  const { triggers, workflowId } = edit;
  if (triggers.info === null || workflowId === null) return null;
  const hook = triggers.info.webhooks.find((entry) => entry.node_id === nodeId);
  if (hook === undefined) return <p className="muted">{SAVE_WEBHOOK}</p>;
  return <WebhookDetails workflowId={workflowId} hook={hook} refresh={triggers.refresh} />;
}

function TriggerLoadError({ triggers }: { readonly triggers: TriggerApi }) {
  if (triggers.error === null) return null;
  return (
    <div className="trigger-output">
      <p className="form-error" role="alert">
        {triggers.error}
      </p>
      <Button data-variant="secondary" onClick={triggers.refresh}>
        Try again
      </Button>
    </div>
  );
}

export function NextRun({
  triggers,
  spec,
}: {
  readonly triggers: TriggerApi;
  readonly spec: TriggerSpec;
}) {
  if (triggers.info === null) return null;
  const status = scheduleStatus(spec, triggers.info);
  if (status.kind === "unsaved") return <p className="muted">{SAVE_SCHEDULE}</p>;
  const schedule = status.entry;
  if (schedule.next_fire === null) return null;
  const text = formatNextFire(schedule.next_fire, schedule.timezone);
  if (text === null) return null;
  return (
    <div className="trigger-output">
      <span className="trigger-output-label">Next run</span>
      <span className="mono">{text}</span>
    </div>
  );
}

export function FollowerLine({
  triggers,
  workflows,
  spec,
}: {
  readonly triggers: TriggerApi;
  readonly workflows: readonly WorkflowSummary[];
  readonly spec: TriggerSpec;
}) {
  if (triggers.info === null) return null;
  const status = followerStatus(spec, triggers.info);
  if (status.kind === "unsaved") return <p className="muted">{SAVE_SCHEDULE}</p>;
  const follower = status.entry;
  const source = workflowDisplayName(
    workflows.find((entry) => entry.id === follower.source_workflow_id)?.name,
  );
  return (
    <p className="muted">
      Follows {source} when it {statusPhrase(follower.on_status)}.
    </p>
  );
}
