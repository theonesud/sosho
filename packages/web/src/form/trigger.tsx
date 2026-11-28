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
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { ComponentType } from "react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { regenerateWebhookToken } from "../api/client";
import type {
  Issue,
  JsonObject,
  Node,
  NodeKind,
  TriggerNode,
  TriggerWebhook,
  WorkflowSummary,
} from "../api/schema";
import { isNode } from "../api/schema";
import type { EditApi, TriggerApi } from "../canvas/canvas";
import { parseRunInput } from "../run/run-state";
import { TriggerRunInput } from "../run/run-views";
import { CopyButton, IconTip } from "../ui/primitives";
import { useNote } from "../workspace/session";
import {
  browserZone,
  createTypeaheadBuffer,
  cronFromEngine,
  cronPreview,
  cronToEngine,
  curlCommand,
  defaultName,
  formatNextFire,
  isSampleInput,
  maskToken,
  matchZone,
  renameTrigger,
  STATUS_OPTIONS,
  sampleInput,
  setTriggerField,
  statusPhrase,
  switchMode,
  TRIGGER_MODES,
  type TriggerMode,
  triggerIssueView,
  triggerLabel,
  triggerMessages,
  triggerMode,
} from "./trigger-model";
import { toObject, useDraft } from "./use-draft";

export interface KindBodyProps {
  readonly node: Node;
  readonly issues: readonly Issue[];
  readonly edit: EditApi;
}

export interface KindForm {
  readonly Body: ComponentType<KindBodyProps>;
  readonly label: (node: Node) => string | null;
  readonly messages: (node: Node, issues: readonly Issue[]) => readonly string[];
}

const triggerForm: KindForm = {
  Body: TriggerBody,
  label: (node) => (node.kind === "trigger" ? triggerLabel(node) : null),
  messages: (node, issues) => (node.kind === "trigger" ? triggerMessages(node, issues) : []),
};

const KIND_FORMS: Partial<Record<NodeKind, KindForm>> = { trigger: triggerForm };

export const kindFormOf = (kind: NodeKind): KindForm | undefined => KIND_FORMS[kind];

export function nodeLabel(node: Node): string {
  return kindFormOf(node.kind)?.label(node) ?? node.name ?? node.id;
}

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

function TriggerForm({ node, issues, edit }: KindBodyProps & { readonly node: TriggerNode }) {
  const { draft, change, flush } = useDraft(node, (next) => edit.updateNode(node.id, next));
  const spec = draftSpec(draft, node);
  const mode = triggerMode(spec);
  const view = triggerIssueView(spec, issues);
  const disabled = !edit.editable;
  const apply = (next: TriggerNode, immediate = false) => change(toObject(next), immediate);

  const needsZone = mode === "cron" && !spec.cron_timezone && !disabled;
  // biome-ignore lint/correctness/useExhaustiveDependencies: fill the zone once when it is missing
  useEffect(() => {
    if (needsZone) apply(setTriggerField(spec, "cron_timezone", browserZone()), true);
  }, [needsZone]);

  function onMode(next: TriggerMode) {
    apply(switchMode(spec, next), true);
    if (isSampleInput(edit.runInput.text)) edit.runInput.onChange(sampleInput(next));
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: blur flushes the pending edit
    <div className="form" onBlur={flush}>
      <Row label="Name" error={view.fields.name}>
        <Input
          aria-label="Name"
          value={spec.name ?? ""}
          placeholder={defaultName(mode)}
          disabled={disabled}
          autoComplete="off"
          onValueChange={(next) => apply(renameTrigger(spec, next))}
        />
      </Row>
      <Row label="Mode" required error={view.fields.mode}>
        <Segmented
          label="Mode"
          value={mode}
          options={TRIGGER_MODES}
          disabled={disabled}
          onChange={onMode}
        />
      </Row>
      {mode === "cron" ? (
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
            onChange={(zone) => apply(setTriggerField(spec, "cron_timezone", zone), true)}
          />
          <NextRun triggers={edit.triggers} />
        </>
      ) : null}
      {mode === "webhook" ? <WebhookField nodeId={node.id} edit={edit} /> : null}
      {mode === "workflow_finished" ? (
        <>
          <SourceField
            value={spec.source_workflow_id ?? null}
            workflows={edit.workflows}
            currentId={edit.workflowId}
            disabled={disabled}
            error={view.fields.source_workflow_id}
            onChange={(id) => apply(setTriggerField(spec, "source_workflow_id", id), true)}
          />
          <Row label="On status" error={view.fields.on_status}>
            <Segmented
              label="On status"
              value={spec.on_status ?? "succeeded"}
              options={STATUS_OPTIONS}
              disabled={disabled}
              onChange={(status) => apply({ ...spec, on_status: status }, true)}
            />
          </Row>
          <FollowerLine triggers={edit.triggers} workflows={edit.workflows} />
        </>
      ) : null}
      <TriggerRunInput input={edit.runInput} note={INPUT_NOTES[mode]} />
      <OutputHint keys={inputKeys(edit.runInput.text)} />
    </div>
  );
}

function draftSpec(draft: JsonObject, fallback: TriggerNode): TriggerNode {
  return isNode(draft) && draft.kind === "trigger" ? draft : fallback;
}

export function TriggerBody(props: KindBodyProps) {
  const { node } = props;
  return node.kind === "trigger" ? <TriggerForm {...props} node={node} /> : null;
}

interface RowProps {
  readonly label: string;
  readonly required?: boolean;
  readonly error: string | undefined;
  readonly hint?: ReactNode;
  readonly children: ReactNode;
}

export function Row({ label, required, error, hint, children }: RowProps) {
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

interface CronProps {
  readonly value: string;
  readonly zone: string;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (engine: string) => void;
}

export function CronField({ value, zone, disabled, error, onChange }: CronProps) {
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
    <Row label="Cron" required error={error} hint={hint}>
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

function jumpToZone(
  event: KeyboardEvent<HTMLElement>,
  items: readonly ZoneOption[],
  buffer: ReturnType<typeof createTypeaheadBuffer>,
) {
  const { key } = event;
  if (key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
  if (key === " " && buffer.text() === "") return;
  event.preventDefault();
  event.stopPropagation();
  const typed = buffer.push(key);
  const at = matchZone(
    items.map((entry) => entry.value),
    typed,
  );
  const rows = event.currentTarget.querySelectorAll<HTMLElement>('[data-slot="select-item"]');
  const row = rows[at];
  if (row === undefined) return;
  const box = row.getBoundingClientRect();
  const x = box.left + 1 + (typed.length % 2);
  row.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      pointerType: "mouse",
      clientX: x,
      clientY: box.top + box.height / 2,
    }),
  );
  row.focus();
}

interface ZoneProps {
  readonly value: string;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (zone: string) => void;
}

export function ZoneField({ value, disabled, error, onChange }: ZoneProps) {
  const options = useMemo(zoneOptions, []);
  const buffer = useRef(createTypeaheadBuffer());
  const items = options.some((entry) => entry.value === value)
    ? options
    : [{ value, label: value }, ...options];
  return (
    <Row label="Time zone" error={error}>
      <Select
        items={items}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next);
        }}
      >
        <SelectTrigger aria-label="Time zone">
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          className="zone-list"
          onKeyDownCapture={(event) => jumpToZone(event, items, buffer.current)}
        >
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

export function SourceField({
  value,
  workflows,
  currentId,
  disabled,
  error,
  onChange,
}: SourceProps) {
  const others = workflows.filter((entry) => entry.id !== currentId);
  const nameOf = (id: string) => others.find((entry) => entry.id === id)?.name ?? id;
  return (
    <Row label="Source workflow" required error={error}>
      <Select
        value={value}
        disabled={disabled}
        placeholder="Choose a workflow"
        onValueChange={(next) => onChange(typeof next === "string" ? next : null)}
      >
        <SelectTrigger aria-label="Source workflow">
          <SelectValue>{value === null ? "Choose a workflow" : nameOf(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {others.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {entry.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}

export function OutputHint({ keys }: { readonly keys: readonly string[] }) {
  const { note, notify } = useNote();
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(`Copied ${text} to the clipboard.`);
    } catch {
      notify("Copy failed. The browser blocked clipboard access.");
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
        <span className="muted" role="status">
          {note}
        </span>
      )}
    </div>
  );
}

const SAVE_WEBHOOK = "Save to create this webhook.";
const SAVE_SCHEDULE = "Save to schedule this trigger.";

async function copySecret(text: string, notify: (text: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    notify("Copied the curl command.");
  } catch {
    notify("Copy failed. The browser blocked clipboard access.");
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

function WebhookDetails({ workflowId, hook, refresh }: DetailsProps) {
  const [shown, setShown] = useState(false);
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const { note, notify } = useNote();

  async function regenerate() {
    setPending(true);
    try {
      await regenerateWebhookToken(workflowId, hook.node_id);
      refresh();
      setShown(false);
      setAsking(false);
    } catch (caught) {
      notify(`Regenerate failed. ${caught instanceof Error ? caught.message : String(caught)}`);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Row label="Webhook URL" error={undefined}>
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
      <Row label="Token" error={undefined}>
        <div className="form-inline">
          <InputGroup className="token-group">
            <Input
              aria-label="Webhook token"
              className="mono"
              value={shown ? hook.token : maskToken(hook.token)}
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
          <CopyButton value={hook.token} label="Copy webhook token" />
          <IconTip icon="keyRotate" label="Regenerate token" onClick={() => setAsking(true)} />
        </div>
      </Row>
      {note === null ? null : (
        <span className="muted" role="status">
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

export function WebhookField({
  nodeId,
  edit,
}: {
  readonly nodeId: string;
  readonly edit: EditApi;
}) {
  const { triggers, workflowId } = edit;
  if (triggers.info === null || workflowId === null) return null;
  const hook = triggers.info.webhooks.find((entry) => entry.node_id === nodeId);
  if (hook === undefined) return <p className="muted">{SAVE_WEBHOOK}</p>;
  return <WebhookDetails workflowId={workflowId} hook={hook} refresh={triggers.refresh} />;
}

export function NextRun({ triggers }: { readonly triggers: TriggerApi }) {
  if (triggers.info === null) return null;
  const schedule = triggers.info.schedules[0];
  if (schedule === undefined) return <p className="muted">{SAVE_SCHEDULE}</p>;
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
}: {
  readonly triggers: TriggerApi;
  readonly workflows: readonly WorkflowSummary[];
}) {
  if (triggers.info === null) return null;
  const follower = triggers.info.followers[0];
  if (follower === undefined) return <p className="muted">{SAVE_SCHEDULE}</p>;
  const source =
    workflows.find((entry) => entry.id === follower.source_workflow_id)?.name ??
    follower.source_workflow_id;
  return (
    <p className="muted">
      Follows {source} when it {statusPhrase(follower.on_status)}.
    </p>
  );
}
