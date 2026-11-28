import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Separator } from "@ui-sdk/react/separator";
import { Toggle } from "@ui-sdk/react/toggle";
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useEffect, useState } from "react";
import type { RunStatus } from "../api/schema";
import type { EditApi } from "../canvas/canvas";
import { availableActions, isTerminal, type RunAvailability } from "../run/run-state";
import { MAX_NAME } from "../state/graph";
import type { IconName } from "../ui/primitives";
import { Icon, IconTip, Reveal, RunStatusBadge } from "../ui/primitives";

export interface HudProps {
  readonly name: string;
  readonly version: number | null;
  readonly dirty: boolean;
  readonly runMode: boolean;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly saveLabel: string;
  readonly issues: readonly string[];
  readonly onRename: (name: string) => Promise<string | null>;
  readonly onSave: () => void;
  readonly runButton: RunButtonProps;
  readonly runBar: RunBarProps;
  readonly tools: Omit<HudToolsProps, "runMode">;
}

function WorkflowIssues({ messages }: { readonly messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <ul className="hud-issues" aria-label="Workflow issues">
      {messages.map((message) => (
        <li key={message}>
          <Icon name="warning" size={14} />
          <span>{message}</span>
        </li>
      ))}
    </ul>
  );
}

export function Hud(props: HudProps) {
  const { dirty, runMode, saving, canSave, saveLabel } = props;
  return (
    <div className="hud-wrap">
      <div className="hud" role="toolbar" aria-label="Workflow">
        <NameField name={props.name} disabled={runMode} onRename={props.onRename} />
        {props.version === null ? null : (
          <span className="hud-version" title="Opened version">
            v{props.version}
          </span>
        )}
        {dirty ? (
          <span
            className="hud-dirty"
            role="img"
            aria-label="Unsaved changes"
            title="Unsaved changes"
          />
        ) : null}
        {runMode ? <RunBar {...props.runBar} /> : null}
        <HudTools runMode={runMode} {...props.tools} />
        <Button data-variant="secondary" onClick={props.onSave} disabled={!canSave}>
          {saving ? <span className="spinner" aria-hidden="true" /> : null}
          {saveLabel}
        </Button>
        <RunButton {...props.runButton} />
      </div>
      <WorkflowIssues messages={props.issues} />
    </div>
  );
}

interface NameFieldProps {
  readonly name: string;
  readonly disabled: boolean;
  readonly onRename: (name: string) => Promise<string | null>;
}

export function NameField({ name, disabled, onRename }: NameFieldProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open() {
    setDraft(name);
    setError(null);
    setEditing(true);
  }
  function cancel() {
    setEditing(false);
    setError(null);
  }
  async function commit() {
    const next = draft.trim();
    if (pending) return;
    if (next === "" || next === name) {
      cancel();
      return;
    }
    setPending(true);
    setError(null);
    const failure = await onRename(next);
    setPending(false);
    if (failure === null) setEditing(false);
    else setError(failure);
  }

  if (!editing) {
    return (
      <div className="hud-name" data-disabled={disabled ? "" : undefined}>
        <Tooltip>
          <TooltipTrigger
            render={
              <button type="button" className="hud-name-view" disabled={disabled} onClick={open} />
            }
          >
            <span className="hud-name-text">{name}</span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{name}</TooltipContent>
        </Tooltip>
        {disabled ? null : (
          <button type="button" className="hud-name-pencil" aria-label="Edit name" onClick={open}>
            <Icon name="pencil" size={14} />
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="hud-name" data-editing="">
      <Input
        className="hud-name-input"
        aria-label="Workflow name"
        value={draft}
        maxLength={MAX_NAME}
        disabled={pending}
        autoFocus
        aria-invalid={error !== null}
        onValueChange={(value) => setDraft(value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
          if (event.key === "Escape") {
            event.stopPropagation();
            cancel();
          }
        }}
      />
      <Button
        data-variant="primary"
        aria-label="Save name"
        disabled={pending}
        onClick={() => void commit()}
      >
        {pending ? <span className="spinner" aria-hidden="true" /> : <Icon name="tick" />}
      </Button>
      {error === null ? null : (
        <p className="hud-name-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export interface HudToolsProps {
  readonly runMode: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly edit: EditApi;
  readonly boxTool: boolean;
  readonly onBoxTool: (on: boolean) => void;
}

function BoxToolToggle({
  pressed,
  onChange,
}: {
  readonly pressed: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  return (
    <Tooltip shortcut="shift">
      <TooltipTrigger
        render={
          <Toggle
            data-variant="ghost"
            aria-label="Select tool"
            pressed={pressed}
            onPressedChange={onChange}
          />
        }
      >
        <Icon name="select" />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Select tool: drag a box. Hold Space to pan.
        <TooltipShortcut />
      </TooltipContent>
    </Tooltip>
  );
}

export function HudTools(props: HudToolsProps) {
  const { runMode, edit } = props;
  const show = hudVisibility({
    runMode,
    editable: edit.editable,
    canUndo: props.canUndo,
    canRedo: props.canRedo,
    canPaste: edit.canPaste,
    hasSelection: edit.canDelete,
    selectedCount: edit.selectedCount,
    nodeCount: edit.nodeCount,
  });
  return (
    <>
      <Reveal show={show.history} group>
        <div className="hud-group">
          <Reveal show={show.undo}>
            <IconTip icon="undo" label="Undo" shortcut="mod+z" onClick={props.onUndo} />
          </Reveal>
          <Reveal show={show.redo}>
            <IconTip icon="redo" label="Redo" shortcut="mod+shift+z" onClick={props.onRedo} />
          </Reveal>
        </div>
        <Separator orientation="vertical" />
      </Reveal>
      <Reveal show={show.clipboard} group>
        <div className="hud-group">
          <Reveal show={show.copy}>
            <IconTip icon="copy" label="Copy" shortcut="mod+c" onClick={() => void edit.copy()} />
          </Reveal>
          <Reveal show={show.paste}>
            <IconTip icon="paste" label="Paste" shortcut="mod+v" onClick={edit.paste} />
          </Reveal>
          <Reveal show={show.duplicate}>
            <IconTip icon="duplicate" label="Duplicate" shortcut="mod+d" onClick={edit.duplicate} />
          </Reveal>
          <Reveal show={show.remove}>
            <IconTip
              icon="trash"
              label="Delete selection"
              shortcut="delete"
              onClick={edit.deleteSelected}
            />
          </Reveal>
        </div>
        <Separator orientation="vertical" />
      </Reveal>
      <Reveal show={show.selection} group>
        <div className="hud-group">
          <Reveal show={show.selectAll}>
            <IconTip
              icon="selectAll"
              label="Select all"
              shortcut="mod+a"
              onClick={edit.selectAll}
            />
          </Reveal>
          <BoxToolToggle pressed={props.boxTool} onChange={props.onBoxTool} />
        </div>
        <Separator orientation="vertical" />
      </Reveal>
    </>
  );
}

export interface HudState {
  readonly runMode: boolean;
  readonly editable: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canPaste: boolean;
  readonly hasSelection: boolean;
  readonly selectedCount: number;
  readonly nodeCount: number;
}

export interface HudVisibility {
  readonly undo: boolean;
  readonly redo: boolean;
  readonly copy: boolean;
  readonly paste: boolean;
  readonly duplicate: boolean;
  readonly remove: boolean;
  readonly selectAll: boolean;
  readonly boxTool: boolean;
  readonly history: boolean;
  readonly clipboard: boolean;
  readonly selection: boolean;
}

export function hudVisibility(state: HudState): HudVisibility {
  const edit = state.editable && !state.runMode;
  const nodeSelected = state.selectedCount > 0;
  const undo = edit && state.canUndo;
  const redo = edit && state.canRedo;
  const copy = edit && nodeSelected;
  const paste = edit && state.canPaste;
  const duplicate = edit && nodeSelected;
  const remove = edit && state.hasSelection;
  const selectAll = edit && state.nodeCount > 0 && state.selectedCount < state.nodeCount;
  return {
    undo,
    redo,
    copy,
    paste,
    duplicate,
    remove,
    selectAll,
    boxTool: edit,
    history: undo || redo,
    clipboard: copy || paste || duplicate || remove,
    selection: edit,
  };
}

export interface RunButtonProps {
  readonly view: RunButtonView;
  readonly starting: boolean;
  readonly onClick: () => void;
}

const FACE: Readonly<Record<RunButtonKind, { readonly icon: IconName; readonly variant: string }>> =
  {
    run: { icon: "run", variant: "primary" },
    cancel: { icon: "x", variant: "danger" },
    edit: { icon: "pencil", variant: "secondary" },
  };

export function RunButton({ view, starting, onClick }: RunButtonProps) {
  const { kind, label, tip, disabled } = view;
  const face = FACE[kind];
  const button = (
    <Button
      data-variant={face.variant}
      data-kind={kind}
      className="run-btn"
      disabled={disabled}
      onClick={onClick}
    >
      <span key={kind} className="run-btn-face">
        {starting ? <span className="spinner" aria-hidden="true" /> : <Icon name={face.icon} />}
        {label}
      </span>
    </Button>
  );
  if (tip === null) return button;
  if (!disabled) {
    return (
      <Tooltip>
        <TooltipTrigger render={button} />
        <TooltipContent side="bottom">{tip}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="run-btn-wrap" />}>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  );
}

export interface RunBarProps {
  readonly status: RunStatus | null;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly actions: RunAvailability;
  readonly forkNode: string | null;
  readonly busy: boolean;
  readonly onResume: () => void;
  readonly forkName: string | null;
  readonly onFork: () => void;
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${seconds}s`;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function Elapsed({
  status,
  createdAt,
  updatedAt,
}: Pick<RunBarProps, "status" | "createdAt" | "updatedAt">) {
  const live = !isTerminal(status);
  const now = useNow(live);
  if (createdAt === null) return null;
  const end = live ? now : (updatedAt ?? createdAt);
  return (
    <span className="hud-elapsed mono muted" role="timer" aria-label="Elapsed time">
      {formatElapsed(end - createdAt)}
    </span>
  );
}

export function RunBar(props: RunBarProps) {
  const { status, actions, busy } = props;
  return (
    <>
      {status ? <RunStatusBadge status={status} /> : <span className="badge">Run mode</span>}
      <Elapsed status={status} createdAt={props.createdAt} updatedAt={props.updatedAt} />
      {actions.resume ? (
        <IconTip icon="refresh" label="Resume" disabled={busy} onClick={props.onResume} />
      ) : null}
      {actions.fork ? (
        <IconTip
          icon="branch"
          label={props.forkName === null ? "No node to fork from" : `Fork from ${props.forkName}`}
          disabled={busy || props.forkNode === null}
          onClick={props.onFork}
        />
      ) : null}
    </>
  );
}

export type RunButtonKind = "run" | "cancel" | "edit";

export interface RunButtonInput {
  readonly runMode: boolean;
  readonly status: RunStatus | null;
  readonly latest: number | null;
  readonly dirty: boolean;
  readonly inputError: string | null;
  readonly starting: boolean;
  readonly busy: boolean;
}

export interface RunButtonView {
  readonly kind: RunButtonKind;
  readonly label: string;
  readonly tip: string | null;
  readonly disabled: boolean;
}

export const SAVE_FIRST_TIP = "Save first";

export function runButtonView(input: RunButtonInput): RunButtonView {
  const { runMode, status, latest, dirty, inputError, starting, busy } = input;
  if (runMode) {
    if (availableActions(status).cancel) {
      return { kind: "cancel", label: "Cancel", tip: null, disabled: busy };
    }
    return { kind: "edit", label: "Edit", tip: null, disabled: false };
  }
  if (latest === null) return { kind: "run", label: "Run", tip: SAVE_FIRST_TIP, disabled: true };
  if (inputError !== null) return { kind: "run", label: "Run", tip: inputError, disabled: true };
  const tip = dirty ? `Runs v${latest}. Unsaved edits are not included.` : null;
  return { kind: "run", label: "Run", tip, disabled: starting };
}
