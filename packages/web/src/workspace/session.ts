import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  cancelRun,
  createWorkflow,
  deleteWorkflow,
  forkRun,
  getTriggers,
  getVersion,
  resumeRun,
  saveVersion,
  sendInput,
  startRun,
  updateWorkflow,
  useFetch,
  validateDraft,
} from "../api/client";
import type { Catalog } from "../api/schema";
import {
  type Issue,
  isNode,
  type Node,
  type WorkflowDraft,
  type WorkflowSummary,
} from "../api/schema";
import type { EditApi, RunApi, TriggerApi } from "../canvas/canvas";
import {
  clipboardAllowed,
  isFormTarget,
  isTypingTarget,
  resolveShortcut,
  type ShortcutContext,
} from "../canvas/interaction";
import { nodeNameIn } from "../display";
import { nodeFromSchema } from "../form/schema-form";
import { normalizeTrigger, triggerLoadMessage } from "../form/trigger-model";
import { navigate } from "../route";
import {
  availableActions,
  expansionsFor,
  failureOf,
  forkTarget,
  isTerminal,
  nodeStep,
  parseRunInput,
  pendingFor,
  reconcileSent,
} from "../run/run-state";
import type { ReplyFn, RunInputApi } from "../run/run-views";
import { useRun } from "../run/use-run";
import type { EditorAction, EditorState, Selection } from "../state/editor";
import { selectedIds, singleNode } from "../state/editor";
import {
  canAddAfter,
  canLabel,
  copySelection,
  duplicateId,
  duplicateName,
  MAX_NAME,
  minimalDraft,
  newWorkflowId,
  parseClipboard,
  planPaste,
  readBuffer,
  toDraft,
  useClipboardBuffer,
  writeBuffer,
} from "../state/graph";
import {
  clearDraft,
  forgetWorkflow,
  loadRunInput,
  rememberSentInput,
  saveRunInput,
  sentInput,
} from "../state/storage";
import type { Notify } from "../ui/note";
import type { RunBarProps, RunButtonInput, RunButtonProps } from "./hud";
import { runButtonView } from "./hud";
import {
  type Conflict,
  checkedState,
  createRequest,
  fingerprintOf,
  type IssueState,
  refusedState,
  type SaveOutcome,
  saveOutcome,
  UNCHECKED,
} from "./issues";
import { deleteFailure, nextAfterDelete } from "./panel";

interface ActionDeps {
  readonly workflowId: string | null;
  readonly workflow: WorkflowDraft;
  readonly summaries: readonly WorkflowSummary[];
  readonly baseVersion: number;
  readonly openedVersion: number | null;
  readonly onSaved: (version: number, saved: WorkflowDraft) => void;
  readonly refresh: () => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type SetFlag = (value: boolean) => void;

interface Report {
  readonly clear: () => void;
  readonly failure: (outcome: SaveOutcome, workflowId: string, workflow: WorkflowDraft) => void;
}
type SetError = (value: string | null) => void;

export interface DuplicateSource {
  readonly id: string;
  readonly name: string;
  readonly version: number;
}

function useCreateActions(deps: ActionDeps, setBusy: SetFlag, setError: SetError) {
  const { summaries, refresh } = deps;

  const create = useCallback(
    async (id: string, name: string, load: () => Promise<WorkflowDraft>) => {
      setBusy(true);
      setError(null);
      try {
        const draft = await load();
        const created = await createWorkflow(createRequest(id, name, draft));
        refresh();
        navigate({ kind: "workflow", id, version: created.latest_version, runId: null });
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [refresh, setBusy, setError],
  );

  const createNew = useCallback(
    () =>
      create(newWorkflowId(Date.now()), "New workflow", () =>
        Promise.resolve(minimalDraft("New workflow")),
      ),
    [create],
  );

  const importWorkflow = useCallback(
    async (file: File) => {
      setBusy(true);
      setError(null);
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as {
          readonly name?: string;
          readonly id?: string;
          readonly version?: number;
        };
        const draft =
          parsed.id !== undefined && parsed.version !== undefined
            ? toDraft(parsed as never)
            : (parsed as WorkflowDraft);
        const name = (parsed.name ?? "Imported workflow").slice(0, MAX_NAME);
        await create(newWorkflowId(Date.now()), name || "Imported workflow", () =>
          Promise.resolve(draft),
        );
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [create, setBusy, setError],
  );

  const duplicate = useCallback(
    (source: DuplicateSource) => {
      const taken = new Set(summaries.map((item) => item.id));
      return create(duplicateId(source.id, taken), duplicateName(source.name), async () =>
        toDraft(await getVersion(source.id, source.version)),
      );
    },
    [create, summaries],
  );

  return { createNew, duplicate, importWorkflow };
}

function useSaveActions(deps: ActionDeps, setSaving: SetFlag, setError: SetError, report: Report) {
  const { workflowId, workflow, baseVersion, onSaved, refresh } = deps;

  const save = useCallback(
    async (name: string): Promise<number | null> => {
      if (workflowId === null) return null;
      setSaving(true);
      setError(null);
      report.clear();
      try {
        const saved = await saveVersion(
          workflowId,
          { ...workflow, name: name.slice(0, MAX_NAME) || workflow.name },
          baseVersion,
        );
        onSaved(saved.version, workflow);
        refresh();
        return saved.version;
      } catch (caught) {
        report.failure(saveOutcome(caught), workflowId, workflow);
        return null;
      } finally {
        setSaving(false);
      }
    },
    [workflowId, workflow, baseVersion, onSaved, refresh, setSaving, setError, report],
  );

  const renameById = useCallback(
    async (id: string, name: string): Promise<string | null> => {
      try {
        await updateWorkflow(id, { name });
        refresh();
        return null;
      } catch (caught) {
        return messageOf(caught);
      }
    },
    [refresh],
  );

  const rename = useCallback(
    (name: string): Promise<string | null> =>
      workflowId === null ? Promise.resolve("No workflow is open.") : renameById(workflowId, name),
    [workflowId, renameById],
  );

  return { save, rename, renameById };
}

function useDeleteAction(deps: ActionDeps) {
  const { workflowId, summaries, refresh } = deps;
  const [gone, setGone] = useState<readonly string[]>([]);
  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await deleteWorkflow(id);
      } catch (caught) {
        return deleteFailure(caught);
      }
      forgetWorkflow(id);
      setGone((ids) => [...ids, id]);
      if (id === workflowId) {
        const next = nextAfterDelete(summaries, id);
        if (next === null) navigate({ kind: "home", runId: null }, { replace: true });
        else navigate({ kind: "workflow", id: next, version: null, runId: null });
      }
      refresh();
      return null;
    },
    [workflowId, summaries, refresh],
  );
  return { gone, remove };
}

function useSaveReport(setError: SetError) {
  const [refused, setRefused] = useState<IssueState>(UNCHECKED);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const report = useMemo<Report>(
    () => ({
      clear: () => {
        setRefused(UNCHECKED);
        setConflict(null);
      },
      failure: (outcome, workflowId, workflow) => {
        if (outcome.kind === "conflict") {
          setConflict({ currentVersion: outcome.currentVersion });
        } else if (outcome.kind === "refused") {
          setRefused(refusedState(workflowId, fingerprintOf(workflow), outcome.issues));
          setError(outcome.message);
        } else setError(outcome.message);
      },
    }),
    [setError],
  );
  return { refused, conflict, report };
}

function useReload(deps: ActionDeps, report: Report) {
  const { workflowId, openedVersion, refresh } = deps;
  return useCallback(() => {
    if (workflowId === null) return;
    clearDraft(workflowId, openedVersion);
    report.clear();
    refresh();
    navigate({ kind: "workflow", id: workflowId, version: null, runId: null });
  }, [workflowId, openedVersion, refresh, report]);
}

export function useActions(deps: ActionDeps) {
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refused, conflict, report } = useSaveReport(setError);
  const { createNew, duplicate, importWorkflow } = useCreateActions(deps, setBusy, setError);
  const { save, rename, renameById } = useSaveActions(deps, setSaving, setError, report);
  const { gone, remove } = useDeleteAction(deps);
  const reload = useReload(deps, report);

  return {
    saving,
    busy,
    refused,
    conflict,
    error,
    clearIssues: report.clear,
    reload,
    createNew,
    duplicate,
    importWorkflow,
    save,
    rename,
    renameById,
    gone,
    remove,
  };
}

export const TRIGGER_SKIPPED = "Trigger skipped: a workflow has one trigger.";
export const NOTHING_TO_PASTE = "Nothing to paste. The clipboard holds no nodes.";

interface EditingOptions {
  readonly state: EditorState;
  readonly dispatch: (action: EditorAction) => void;
  readonly catalog: Catalog | null;
  readonly editable: boolean;
  readonly runInput: RunInputApi;
  readonly workflowId: string | null;
  readonly workflows: readonly WorkflowSummary[];
  readonly notify: Notify;
  readonly triggers: TriggerApi;
  readonly clock?: () => number;
}

function contextOf(editable: boolean, target: EventTarget | null): ShortcutContext {
  return { editable, typing: isTypingTarget(target), form: isFormTarget(target) };
}

function countLabel(count: number): string {
  return count === 1 ? "1 node" : `${count} nodes`;
}

function useClipboardActions(options: EditingOptions) {
  const { dispatch, notify } = options;
  const latest = useRef(options);
  latest.current = options;

  return useMemo(() => {
    const copyText = (): string | null => {
      const { state } = latest.current;
      return copySelection(state.workflow, selectedIds(state.selection));
    };
    const pasteText = (text: string) => {
      const plan = planPaste(latest.current.state.workflow, text);
      if (!plan) return notify(NOTHING_TO_PASTE);
      dispatch({ type: "paste", text });
      if (plan.skippedTrigger) notify(TRIGGER_SKIPPED);
    };
    return {
      copyText,
      pasteText,
      copy: async () => {
        const text = copyText();
        if (text === null || !latest.current.editable) return;
        writeBuffer(text);
        notify(`Copied ${countLabel(selectedIds(latest.current.state.selection).length)}.`);
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          return;
        }
      },
      paste: () => {
        if (!latest.current.editable) return;
        const text = readBuffer();
        if (text === null) return notify(NOTHING_TO_PASTE);
        pasteText(text);
      },
      duplicate: () => {
        const text = copyText();
        if (text !== null && latest.current.editable) pasteText(text);
      },
    };
  }, [dispatch, notify]);
}

function useEditingKeys(
  options: EditingOptions,
  clipboard: ReturnType<typeof useClipboardActions>,
) {
  const { dispatch, notify } = options;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const shortcut = resolveShortcut(event, contextOf(latest.current.editable, event.target));
      if (shortcut === "undo" || shortcut === "redo") {
        event.preventDefault();
        dispatch({ type: shortcut });
      } else if (shortcut === "escape") {
        if (!event.defaultPrevented && latest.current.state.selection.kind !== null) {
          dispatch({ type: "select", selection: { kind: null } });
        }
      } else if (shortcut === "delete") {
        event.preventDefault();
        dispatch({ type: "deleteSelection" });
      } else if (shortcut === "selectAll") {
        event.preventDefault();
        dispatch({ type: "selectAll" });
      } else if (shortcut === "duplicate") {
        event.preventDefault();
        clipboard.duplicate();
      }
    }
    function onCopy(event: ClipboardEvent) {
      const { editable } = latest.current;
      if (!clipboardAllowed(contextOf(editable, event.target))) return;
      const text = clipboard.copyText();
      if (text === null) return;
      writeBuffer(text);
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
      notify(`Copied ${countLabel(selectedIds(latest.current.state.selection).length)}.`);
    }
    function onPaste(event: ClipboardEvent) {
      if (!clipboardAllowed(contextOf(latest.current.editable, event.target))) return;
      const system = event.clipboardData?.getData("text/plain") ?? "";
      const text = parseClipboard(system) ? system : (readBuffer() ?? system);
      if (text === "") return;
      event.preventDefault();
      clipboard.pasteText(text);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [dispatch, notify, clipboard]);
}

function addAfter(
  catalog: Catalog | null,
  dispatch: (action: EditorAction) => void,
  from: string,
  kind: string,
): void {
  const entry = catalog?.kinds.find((item) => item.kind === kind);
  if (!entry) return;
  const node = nodeFromSchema(entry.json_schema, kind, kind);
  if (!isNode(node)) return;
  const added = node.kind === "trigger" ? normalizeTrigger(node) : node;
  dispatch({ type: "addNode", node: added, from });
}

export function useEditing(options: EditingOptions): EditApi {
  const { state, dispatch, catalog, editable, runInput, workflowId, workflows, triggers } = options;
  const clock = options.clock ?? Date.now;
  const clipboard = useClipboardActions(options);
  useEditingKeys(options, clipboard);
  const selectedCount = selectedIds(state.selection).length;
  const nodeCount = state.workflow.nodes.length;
  const canDelete = state.selection.kind !== null;
  const canPaste = useClipboardBuffer();

  return useMemo(
    () => ({
      editable,
      catalog,
      runInput,
      workflowId,
      workflows,
      triggers,
      canAddAfter: (from, kind) => canAddAfter(state.workflow, from, kind),
      canLabel: (edge) => canLabel(state.workflow, edge),
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
      copy: clipboard.copy,
      paste: clipboard.paste,
      duplicate: clipboard.duplicate,
      deleteSelected: () => dispatch({ type: "deleteSelection" }),
      selectAll: () => dispatch({ type: "selectAll" }),
      updateNode: (id, node) => dispatch({ type: "updateNode", id, node, at: clock() }),
      deleteNode: (id) => {
        dispatch({ type: "selectNodes", ids: [id] });
        dispatch({ type: "deleteSelection" });
      },
      addAfter: (from, kind) => addAfter(catalog, dispatch, from, kind),
      connect: (source, target) => dispatch({ type: "connect", source, target }),
      patchEdge: (id, patch) => dispatch({ type: "patchEdge", id, patch }),
    }),
    [
      editable,
      catalog,
      runInput,
      workflowId,
      workflows,
      triggers,
      dispatch,
      clipboard,
      state.workflow,
      clock,
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
    ],
  );
}

const VALIDATE_DELAY_MS = 400;

function failureIssues(error: unknown): readonly Issue[] {
  if (error instanceof ApiError && error.issues.length > 0) return error.issues;
  const message = error instanceof Error ? error.message : String(error);
  return [{ code: "validate_failed", message: `Validation failed: ${message}`, node: null }];
}

export function useValidation(
  workflowId: string | null,
  draft: WorkflowDraft,
  enabled: boolean,
): IssueState {
  const [checked, setChecked] = useState<IssueState>(UNCHECKED);

  useEffect(() => {
    if (workflowId === null || !enabled) {
      setChecked(UNCHECKED);
      return;
    }
    const controller = new AbortController();
    const print = fingerprintOf(draft);
    const timer = setTimeout(() => {
      validateDraft(draft, workflowId, controller.signal).then(
        (response) => {
          if (!controller.signal.aborted) {
            setChecked(checkedState(workflowId, print, response.issues));
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setChecked(checkedState(workflowId, print, failureIssues(error)));
        },
      );
    }, VALIDATE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workflowId, draft, enabled]);

  return checked;
}

interface RunModeOptions {
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly dirty: boolean;
  readonly openedVersion: number | null;
  readonly latest: number | null;
  readonly onEdit: () => void;
  readonly selection: Selection;
  readonly dispatch: (action: EditorAction) => void;
  readonly refreshRuns: () => void;
  readonly openedNodes: readonly Node[];
  readonly saveCurrent: () => Promise<number | null>;
  readonly notify: Notify;
}

function useRunInput(workflowId: string | null, notify: Notify) {
  const [text, setText] = useState(() => (workflowId ? loadRunInput(workflowId) : "{}"));
  useEffect(() => {
    if (workflowId !== null) setText(loadRunInput(workflowId));
  }, [workflowId]);
  const onChange = useCallback(
    (next: string) => {
      setText(next);
      if (workflowId === null) return;
      const result = saveRunInput(workflowId, next);
      if (!result.ok) notify(result.message, "danger");
    },
    [workflowId, notify],
  );
  return { text, onChange };
}

const firstTriggerId = (nodes: readonly Node[]): string | null =>
  nodes.find((node) => node.kind === "trigger")?.id ?? null;

const humanIdsOf = (nodes: readonly Node[]): ReadonlySet<string> =>
  new Set(nodes.filter((node) => node.kind === "human").map((node) => node.id));

function useAutoExpand(
  runId: string | null,
  pending: readonly { readonly node_id: string }[],
  dispatch: (action: EditorAction) => void,
) {
  const handled = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (runId === null) return;
    const next = expansionsFor(handled.current, runId, pending);
    handled.current = next.handled;
    for (const id of next.ids) dispatch({ type: "selectNodes", ids: [id] });
  }, [runId, pending, dispatch]);
}

type SetText = (value: string | null) => void;

function useRunWorkflow(workflowId: string | null, runId: string | null, version: number | null) {
  const fetched = useFetch(
    workflowId === null || runId === null || version === null
      ? null
      : (signal) => getVersion(workflowId, version, signal),
    `runwf:${workflowId}:${version}`,
  ).data;
  return fetched && fetched.id === workflowId ? fetched : null;
}

interface StartOptions {
  readonly workflowId: string | null;
  readonly latest: number | null;
  readonly openedVersion: number | null;
  readonly openedNodes: readonly Node[];
  readonly parsed: ReturnType<typeof parseRunInput>;
  readonly dirty: boolean;
  readonly saveCurrent: () => Promise<number | null>;
  readonly refreshRuns: () => void;
  readonly notify: Notify;
  readonly setError: SetText;
}

function useStartRun(options: StartOptions) {
  const { workflowId, latest, openedVersion, openedNodes, parsed, dirty, saveCurrent } = options;
  const { refreshRuns, notify, setError } = options;
  const [starting, setStarting] = useState(false);
  const start = useCallback(async () => {
    if (workflowId === null || !parsed.ok) return;
    if (latest === null && !dirty) return;
    setStarting(true);
    setError(null);
    try {
      let runVersion = latest;
      let savedNow = false;
      if (dirty || runVersion === null) {
        const saved = await saveCurrent();
        if (saved === null) return;
        runVersion = saved;
        savedNow = true;
      }
      if (runVersion === null) return;
      const nodes =
        runVersion === openedVersion
          ? openedNodes
          : (await getVersion(workflowId, runVersion)).nodes;
      const triggerNode = firstTriggerId(nodes);
      const ref = await startRun(workflowId, {
        version: runVersion,
        input: parsed.value,
        ...(triggerNode === null ? {} : { trigger_node: triggerNode }),
      });
      const kept = rememberSentInput(ref.run_id, parsed.value);
      if (!kept.ok) notify(kept.message, "danger");
      refreshRuns();
      navigate({
        kind: "workflow",
        id: workflowId,
        version: savedNow ? runVersion : (openedVersion ?? runVersion),
        runId: ref.run_id,
      });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setStarting(false);
    }
  }, [
    workflowId,
    latest,
    parsed,
    openedVersion,
    refreshRuns,
    openedNodes,
    notify,
    setError,
    dirty,
    saveCurrent,
  ]);
  return { starting, start };
}

interface ControlsOptions {
  readonly run: ReturnType<typeof useRun>;
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly forkNode: string | null;
  readonly version: number | null;
  readonly refreshRuns: () => void;
  readonly setError: SetText;
}

function useRunControls(options: ControlsOptions) {
  const { run, workflowId, runId, forkNode, version, refreshRuns, setError } = options;
  const { refresh, reopen } = run;
  const [busy, setBusy] = useState(false);
  const guarded = useCallback(
    async (task: () => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await task();
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [setError],
  );
  const onCancel = () =>
    runId === null
      ? undefined
      : guarded(async () => {
          await cancelRun(runId);
          await refresh();
          refreshRuns();
        });
  const onResume = () =>
    runId === null
      ? undefined
      : guarded(async () => {
          await resumeRun(runId);
          reopen();
          await refresh();
          refreshRuns();
        });
  const onFork = () =>
    runId === null || workflowId === null || forkNode === null
      ? undefined
      : guarded(async () => {
          const ref = await forkRun(runId, { node_id: forkNode });
          const sent = sentInput(runId);
          if (sent) rememberSentInput(ref.run_id, sent);
          refreshRuns();
          navigate({ kind: "workflow", id: workflowId, version, runId: ref.run_id });
        });
  return { busy, onCancel, onResume, onFork };
}

function useHumanReplies(runId: string | null, run: ReturnType<typeof useRun>) {
  const { refresh } = run;
  const detail = run.state.detail;
  const [repliesSent, setSent] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setSent((current) => reconcileSent(current, detail)), [detail]);
  const reply: ReplyFn = useCallback(
    async (item, action, value) => {
      if (runId === null) return "No run is open.";
      try {
        await sendInput(runId, {
          node_id: item.node_id,
          reply: value === undefined ? { action } : { action, value },
        });
        setSent((current) => new Set(current).add(item.run_id));
        await refresh();
        return null;
      } catch (caught) {
        return messageOf(caught);
      }
    },
    [runId, refresh],
  );
  return { repliesSent, reply };
}

interface RunApiOptions {
  readonly runId: string | null;
  readonly run: ReturnType<typeof useRun>;
  readonly triggerIds: ReadonlySet<string>;
  readonly repliesSent: ReadonlySet<string>;
  readonly reply: ReplyFn;
}

function useRunApi(options: RunApiOptions): RunApi | undefined {
  const { runId, run, triggerIds, repliesSent, reply } = options;
  const { state, statuses, status } = run;
  const detail = state.detail;
  return useMemo(() => {
    if (runId === null) return undefined;
    const runInput = sentInput(runId);
    return {
      statusOf: (id) => statuses.get(id),
      infoOf: (id) => ({
        status: statuses.get(id),
        step: nodeStep(detail, id),
        failure: statuses.get(id) === "failed" ? failureOf(state, id) : null,
        pending: isTerminal(status) ? null : pendingFor(state, id),
        input: triggerIds.has(id) ? runInput : null,
        sent: repliesSent.has(pendingFor(state, id)?.run_id ?? ""),
        onReply: reply,
      }),
    };
  }, [runId, status, statuses, detail, state, triggerIds, reply, repliesSent]);
}

interface RunButtonOptions extends RunButtonInput {
  readonly onRun: () => void;
  readonly onCancel: () => void;
  readonly onEdit: () => void;
}

function buildRunButton(options: RunButtonOptions): RunButtonProps {
  const { onRun, onCancel, onEdit, ...input } = options;
  const view = runButtonView(input);
  return {
    view,
    starting: input.starting,
    onClick: () => {
      if (view.kind === "run") onRun();
      else if (view.kind === "cancel") onCancel();
      else onEdit();
    },
  };
}

function buildRunBar(
  run: ReturnType<typeof useRun>,
  nodes: readonly Node[],
  forkNode: string | null,
  controls: ReturnType<typeof useRunControls>,
): RunBarProps {
  const summary = run.state.detail?.summary;
  return {
    status: run.status,
    createdAt: summary?.created_at ?? null,
    updatedAt: summary?.updated_at ?? null,
    actions: availableActions(run.status, summary?.dbos_status ?? null),
    forkNode,
    forkName: forkNode === null ? null : nodeNameIn(nodes, forkNode),
    busy: controls.busy,
    onResume: () => void controls.onResume(),
    onFork: () => void controls.onFork(),
  };
}

export function useRunMode(options: RunModeOptions) {
  const { workflowId, runId, dirty, openedVersion, latest, selection, dispatch, notify } = options;
  const { refreshRuns, openedNodes, onEdit, saveCurrent } = options;
  const run = useRun(runId);
  const { state, statuses, status, setHumanIds } = run;
  const detail = state.detail;
  const version = detail?.summary.version ?? null;
  const shown = useRunWorkflow(workflowId, runId, version);
  const nodes = shown?.nodes;
  const input = useRunInput(workflowId, notify);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setHumanIds(humanIdsOf(nodes ?? [])), [nodes, setHumanIds]);
  useAutoExpand(runId, detail?.pending_human ?? [], dispatch);

  const parsed = parseRunInput(input.text);
  const { starting, start } = useStartRun({
    workflowId,
    latest,
    openedVersion,
    openedNodes,
    parsed,
    dirty,
    saveCurrent,
    refreshRuns,
    notify,
    setError,
  });
  const triggerIds = useMemo(
    () => new Set((nodes ?? []).filter((node) => node.kind === "trigger").map((node) => node.id)),
    [nodes],
  );
  const forkNode = forkTarget(state, statuses, singleNode(selection), triggerIds);
  const controls = useRunControls({
    run,
    workflowId,
    runId,
    forkNode,
    version,
    refreshRuns,
    setError,
  });
  const { repliesSent, reply } = useHumanReplies(runId, run);
  const runApi = useRunApi({ runId, run, triggerIds, repliesSent, reply });

  const runButton = buildRunButton({
    runMode: runId !== null,
    status,
    latest,
    dirty,
    inputError: parsed.ok ? null : "The run input is not valid JSON.",
    starting,
    busy: controls.busy,
    onRun: () => void start(),
    onCancel: () => void controls.onCancel(),
    onEdit,
  });
  const runBar = buildRunBar(run, nodes ?? [], forkNode, controls);
  return { input, runApi, runButton, runBar, runShown: shown, runError: error ?? run.error };
}

export function useTriggerInfo(workflowId: string | null, savedVersion: number | null): TriggerApi {
  const id = workflowId ?? "";
  const fetched = useFetch(
    workflowId === null ? null : (signal) => getTriggers(id, signal),
    `triggers:${id}:${savedVersion ?? 0}`,
  );
  return { info: fetched.data, error: triggerLoadMessage(fetched.error), refresh: fetched.refetch };
}
