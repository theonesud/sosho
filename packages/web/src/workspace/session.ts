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
import { nodeFromSchema } from "../form/schema-form";
import { normalizeTrigger } from "../form/trigger-model";
import { navigate } from "../route";
import {
  availableActions,
  failureOf,
  forkTarget,
  isTerminal,
  nodeStep,
  parseRunInput,
  pendingFor,
} from "../run/run-state";
import type { ReplyFn, RunInputApi } from "../run/run-views";
import { useRun } from "../run/use-run";
import type { EditorAction, EditorState, Selection } from "../state/editor";
import { selectedIds, singleNode } from "../state/editor";
import {
  copySelection,
  duplicateId,
  duplicateName,
  freshIssues,
  hasTrigger,
  issuesFromDetail,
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
import { loadRunInput, rememberSentInput, saveRunInput, sentInput } from "../state/storage";
import type { RunBarProps, RunButtonProps } from "./hud";
import { runButtonView } from "./hud";
import { deleteFailure, nextAfterDelete } from "./panel";

interface ActionDeps {
  readonly workflowId: string | null;
  readonly workflow: WorkflowDraft;
  readonly summaries: readonly WorkflowSummary[];
  readonly onSaved: (version: number) => void;
  readonly refresh: () => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type SetFlag = (value: boolean) => void;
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
        await createWorkflow({ id, name });
        const saved = await saveVersion(id, { ...draft, name });
        refresh();
        navigate({ kind: "workflow", id, version: saved.version, runId: null });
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

  const duplicate = useCallback(
    (source: DuplicateSource) => {
      const taken = new Set(summaries.map((item) => item.id));
      return create(duplicateId(source.id, taken), duplicateName(source.name), async () =>
        toDraft(await getVersion(source.id, source.version)),
      );
    },
    [create, summaries],
  );

  return { createNew, duplicate };
}

function useSaveActions(
  deps: ActionDeps,
  setSaving: SetFlag,
  setError: SetError,
  setIssues: (issues: readonly Issue[], nodes: readonly Node[]) => void,
) {
  const { workflowId, workflow, onSaved, refresh } = deps;

  const save = useCallback(
    async (name: string): Promise<number | null> => {
      if (workflowId === null) return null;
      setSaving(true);
      setError(null);
      try {
        const saved = await saveVersion(workflowId, {
          ...workflow,
          name: name.slice(0, MAX_NAME) || workflow.name,
        });
        setIssues([], workflow.nodes);
        onSaved(saved.version);
        refresh();
        return saved.version;
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 422) {
          setIssues(caught.issues, workflow.nodes);
          setError(caught.issues.length === 0 ? caught.message : null);
        } else setError(messageOf(caught));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [workflowId, workflow, onSaved, refresh, setSaving, setError, setIssues],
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

interface Refused {
  readonly issues: readonly Issue[];
  readonly nodes: readonly Node[];
}

const NO_ISSUES: Refused = { issues: [], nodes: [] };

export function useActions(deps: ActionDeps) {
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Refused>(NO_ISSUES);
  const [error, setError] = useState<string | null>(null);
  const setIssues = useCallback(
    (list: readonly Issue[], nodes: readonly Node[]) => setRefused({ issues: list, nodes }),
    [],
  );
  const clearIssues = useCallback(() => setRefused(NO_ISSUES), []);
  const currentNodes = deps.workflow.nodes;
  const issues = useMemo(
    () => freshIssues(refused.issues, refused.nodes, currentNodes),
    [refused, currentNodes],
  );
  const { createNew, duplicate } = useCreateActions(deps, setBusy, setError);
  const { save, rename, renameById } = useSaveActions(deps, setSaving, setError, setIssues);
  const { gone, remove } = useDeleteAction(deps);

  return {
    saving,
    busy,
    issues,
    error,
    clearIssues,
    createNew,
    duplicate,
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
  readonly notify: (text: string) => void;
  readonly triggers: TriggerApi;
}

function contextOf(editable: boolean, target: EventTarget | null): ShortcutContext {
  return { editable, typing: isTypingTarget(target) };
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
      } else if (isFormTarget(event.target)) {
        return;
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

export function useEditing(options: EditingOptions): EditApi {
  const { state, dispatch, catalog, editable, runInput, workflowId, workflows, triggers } = options;
  const clipboard = useClipboardActions(options);
  useEditingKeys(options, clipboard);
  const selectedCount = selectedIds(state.selection).length;
  const nodeCount = state.workflow.nodes.length;
  const canDelete = state.selection.kind !== null;
  const triggerTaken = hasTrigger(state.workflow);
  const canPaste = useClipboardBuffer();

  return useMemo(
    () => ({
      editable,
      catalog,
      runInput,
      workflowId,
      workflows,
      triggers,
      hasTrigger: triggerTaken,
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
      copy: clipboard.copy,
      paste: clipboard.paste,
      duplicate: clipboard.duplicate,
      deleteSelected: () => dispatch({ type: "deleteSelection" }),
      selectAll: () => dispatch({ type: "selectAll" }),
      updateNode: (id, node) => dispatch({ type: "updateNode", id, node }),
      deleteNode: (id) => {
        dispatch({ type: "selectNodes", ids: [id] });
        dispatch({ type: "deleteSelection" });
      },
      addAfter: (from, kind) => {
        const entry = catalog?.kinds.find((item) => item.kind === kind);
        if (!entry) return;
        const node = nodeFromSchema(entry.json_schema, kind, kind);
        if (!isNode(node)) return;
        const added = node.kind === "trigger" ? normalizeTrigger(node) : node;
        dispatch({ type: "addNode", node: added, from });
      },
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
      triggerTaken,
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
    ],
  );
}

const VALIDATE_DELAY_MS = 400;

interface Checked {
  readonly issues: readonly Issue[];
  readonly nodes: WorkflowDraft["nodes"];
}

const NONE: Checked = { issues: [], nodes: [] };

function failureIssues(error: unknown, draft: WorkflowDraft): readonly Issue[] {
  if (error instanceof ApiError && error.issues.length > 0) return error.issues;
  const detail = error instanceof ApiError ? issuesFromDetail(error.body, draft.nodes) : [];
  if (detail.length > 0) return detail;
  const message = error instanceof Error ? error.message : String(error);
  return [{ code: "validate_failed", message: `Validation failed: ${message}`, node: null }];
}

export function useValidation(
  workflowId: string | null,
  draft: WorkflowDraft,
  enabled: boolean,
): readonly Issue[] {
  const [checked, setChecked] = useState<Checked>(NONE);

  useEffect(() => {
    if (workflowId === null || !enabled) {
      setChecked(NONE);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      validateDraft(draft, workflowId, controller.signal).then(
        (response) => {
          if (!controller.signal.aborted)
            setChecked({ issues: response.issues, nodes: draft.nodes });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setChecked({ issues: failureIssues(error, draft), nodes: draft.nodes });
        },
      );
    }, VALIDATE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workflowId, draft, enabled]);

  return useMemo(
    () => freshIssues(checked.issues, checked.nodes, draft.nodes),
    [checked, draft.nodes],
  );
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
}

function useRunInput(workflowId: string | null) {
  const [text, setText] = useState(() => (workflowId ? loadRunInput(workflowId) : "{}"));
  useEffect(() => {
    if (workflowId !== null) setText(loadRunInput(workflowId));
  }, [workflowId]);
  const onChange = useCallback(
    (next: string) => {
      setText(next);
      if (workflowId !== null) saveRunInput(workflowId, next);
    },
    [workflowId],
  );
  return { text, onChange };
}

const firstTriggerId = (nodes: readonly Node[]): string | null =>
  nodes.find((node) => node.kind === "trigger")?.id ?? null;

const humanIdsOf = (nodes: readonly Node[]): ReadonlySet<string> =>
  new Set(nodes.filter((node) => node.kind === "human").map((node) => node.id));

function useAutoExpand(
  runId: string | null,
  pending: readonly { readonly run_id: string; readonly node_id: string }[],
  dispatch: (action: EditorAction) => void,
) {
  const handled = useRef(new Set<string>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: forget handled requests for a new run
  useEffect(() => {
    handled.current = new Set();
  }, [runId]);
  useEffect(() => {
    for (const item of pending) {
      if (handled.current.has(item.run_id)) continue;
      handled.current.add(item.run_id);
      dispatch({ type: "selectNodes", ids: [item.node_id] });
    }
  }, [pending, dispatch]);
}

export function useRunMode(options: RunModeOptions) {
  const { workflowId, runId, dirty, openedVersion, latest, selection, dispatch } = options;
  const run = useRun(runId);
  const { state, statuses, status, setHumanIds } = run;
  const detail = state.detail;
  const version = detail?.summary.version ?? null;
  const runWorkflow = useFetch(
    workflowId === null || runId === null || version === null
      ? null
      : (signal) => getVersion(workflowId, version, signal),
    `runwf:${workflowId}:${version}`,
  ).data;
  const shown = runWorkflow && runWorkflow.id === workflowId ? runWorkflow : null;
  const nodes = shown?.nodes;
  const input = useRunInput(workflowId);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setHumanIds(humanIdsOf(nodes ?? [])), [nodes, setHumanIds]);
  const pending = detail?.pending_human ?? [];
  useAutoExpand(runId, pending, dispatch);

  const parsed = parseRunInput(input.text);
  const { refreshRuns, openedNodes, onEdit } = options;
  const start = useCallback(async () => {
    if (workflowId === null || latest === null || !parsed.ok) return;
    setStarting(true);
    setError(null);
    try {
      const nodes =
        latest === openedVersion ? openedNodes : (await getVersion(workflowId, latest)).nodes;
      const triggerNode = firstTriggerId(nodes);
      const ref = await startRun(workflowId, {
        version: latest,
        input: parsed.value,
        ...(triggerNode === null ? {} : { trigger_node: triggerNode }),
      });
      rememberSentInput(ref.run_id, parsed.value);
      refreshRuns();
      navigate({
        kind: "workflow",
        id: workflowId,
        version: openedVersion ?? latest,
        runId: ref.run_id,
      });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setStarting(false);
    }
  }, [workflowId, latest, parsed, openedVersion, refreshRuns, openedNodes]);

  const guarded = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }, []);

  const { refresh, reopen } = run;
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
  const triggerIds = useMemo(
    () => new Set((nodes ?? []).filter((node) => node.kind === "trigger").map((node) => node.id)),
    [nodes],
  );
  const selected = singleNode(selection);
  const forkNode = forkTarget(state, statuses, selected, triggerIds);
  const onFork = () =>
    runId === null || workflowId === null || forkNode === null
      ? undefined
      : guarded(async () => {
          const ref = await forkRun(runId, { node_id: forkNode });
          const sent = sentInput(runId);
          if (sent) rememberSentInput(ref.run_id, sent);
          refreshRuns();
          navigate({
            kind: "workflow",
            id: workflowId,
            version: detail?.summary.version ?? null,
            runId: ref.run_id,
          });
        });

  const reply: ReplyFn = useCallback(
    async (item, action, value) => {
      if (runId === null) return "No run is open.";
      try {
        await sendInput(runId, {
          node_id: item.node_id,
          reply: value === undefined ? { action } : { action, value },
        });
        await refresh();
        return null;
      } catch (caught) {
        return messageOf(caught);
      }
    },
    [runId, refresh],
  );

  const runApi: RunApi | undefined = useMemo(() => {
    if (runId === null) return undefined;
    const sent = sentInput(runId);
    return {
      statusOf: (id) => statuses.get(id),
      infoOf: (id) => ({
        status: statuses.get(id),
        step: nodeStep(detail, id),
        failure: statuses.get(id) === "failed" ? failureOf(state, id) : null,
        pending: isTerminal(status) ? null : pendingFor(state, id),
        input: triggerIds.has(id) ? sent : null,
        onReply: reply,
      }),
    };
  }, [runId, status, statuses, detail, state, triggerIds, reply]);

  const view = runButtonView({
    runMode: runId !== null,
    status,
    latest,
    dirty,
    inputError: parsed.ok ? null : "The run input is not valid JSON.",
    starting,
    busy,
  });
  const runButton: RunButtonProps = {
    view,
    starting,
    onClick: () => {
      if (view.kind === "run") void start();
      else if (view.kind === "cancel") void onCancel();
      else onEdit();
    },
  };
  const runBar: RunBarProps = {
    status,
    createdAt: detail?.summary.created_at ?? null,
    updatedAt: detail?.summary.updated_at ?? null,
    actions: availableActions(status, detail?.summary.dbos_status ?? null),
    forkNode,
    busy,
    onResume: () => void onResume(),
    onFork: () => void onFork(),
  };
  return {
    input,
    runApi,
    runButton,
    runBar,
    runShown: shown,
    runError: error ?? run.error,
  };
}

export function useTriggerInfo(workflowId: string | null, savedVersion: number | null): TriggerApi {
  const id = workflowId ?? "";
  const fetched = useFetch(
    workflowId === null ? null : (signal) => getTriggers(id, signal),
    `triggers:${id}:${savedVersion ?? 0}`,
  );
  return { info: fetched.data, refresh: fetched.refetch };
}

const NOTE_MS = 4000;

export function useNote() {
  const [note, setNote] = useState<{ readonly text: string; readonly at: number } | null>(null);
  const notify = useCallback((text: string) => setNote({ text, at: Date.now() }), []);
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  return { note: note?.text ?? null, notify };
}
