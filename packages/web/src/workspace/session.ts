import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  cancelRun,
  createWorkflow,
  deleteWorkflow,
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
import type { Issue, Node, WorkflowDraft, WorkflowSummary } from "../api/schema";
import type { RunApi, TriggerApi } from "../canvas/canvas";
import { triggerLoadMessage } from "../form/trigger-model";
import { messageOf } from "../message-of";
import { navigate } from "../route";
import {
  availableActions,
  expansionsFor,
  failureOf,
  isTerminal,
  nodeStep,
  parseRunInput,
  pendingFor,
  reconcileSent,
} from "../run/run-state";
import type { ReplyFn } from "../run/run-views";
import { useRun } from "../run/use-run";
import type { EditorAction } from "../state/editor";
import { FIELD_PROBLEM_MESSAGE, isBlockMessage } from "../state/field-problems";
import {
  duplicateId,
  duplicateName,
  MAX_NAME,
  minimalDraft,
  newWorkflowId,
  toDraft,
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
import { parseImport } from "./import-file";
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
  readonly blocked: string | null;
  readonly onSaved: (version: number, saved: WorkflowDraft) => void;
  readonly refresh: () => void;
}

type SetFlag = (value: boolean) => void;

function useClearRefusal(
  blocked: string | null,
  setError: (update: (text: string | null) => string | null) => void,
) {
  useEffect(() => {
    if (blocked === null) setError((text) => (text !== null && isBlockMessage(text) ? null : text));
  }, [blocked, setError]);
}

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

function useCreate(refresh: () => void, setBusy: SetFlag, setError: SetError) {
  return useCallback(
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
}

function useCreateActions(deps: ActionDeps, setBusy: SetFlag, setError: SetError) {
  const { summaries, refresh } = deps;
  const create = useCreate(refresh, setBusy, setError);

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
        const draft = parseImport(text);
        const name = draft.name.slice(0, MAX_NAME);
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
  const { workflowId, workflow, baseVersion, blocked, onSaved, refresh } = deps;

  const save = useCallback(
    async (name: string): Promise<number | null> => {
      if (workflowId === null) return null;
      if (blocked !== null) {
        setError(FIELD_PROBLEM_MESSAGE);
        return null;
      }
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
    [workflowId, workflow, baseVersion, blocked, onSaved, refresh, setSaving, setError, report],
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
  useClearRefusal(deps.blocked, setError);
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

const VALIDATE_DELAY_MS = 400;

function failureIssues(error: unknown): readonly Issue[] {
  if (error instanceof ApiError && error.issues.length > 0) return error.issues;
  const message = messageOf(error);
  return [
    {
      code: "validate_failed",
      message: `Validation failed: ${message}`,
      node: null,
      severity: "error",
    },
  ];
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
  readonly blocked: string | null;
  readonly openedVersion: number | null;
  readonly latest: number | null;
  readonly onEdit: () => void;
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
  readonly blocked: string | null;
  readonly saveCurrent: () => Promise<number | null>;
  readonly refreshRuns: () => void;
  readonly notify: Notify;
  readonly setError: SetText;
}

interface PreparedRun {
  readonly version: number;
  readonly nodes: readonly Node[];
  readonly savedNow: boolean;
}

type PrepareOptions = Pick<
  StartOptions,
  "latest" | "openedVersion" | "openedNodes" | "dirty" | "saveCurrent"
> & { readonly workflowId: string };

async function prepareRun(options: PrepareOptions): Promise<PreparedRun | null> {
  const { workflowId, latest, openedVersion, openedNodes, dirty, saveCurrent } = options;
  let version = latest;
  let savedNow = false;
  if (dirty || version === null) {
    const saved = await saveCurrent();
    if (saved === null) return null;
    version = saved;
    savedNow = true;
  }
  if (version === null) return null;
  const nodes =
    version === openedVersion ? openedNodes : (await getVersion(workflowId, version)).nodes;
  return { version, nodes, savedNow };
}

function useStartRun(options: StartOptions) {
  const { workflowId, latest, openedVersion, parsed, dirty, blocked } = options;
  const { saveCurrent, openedNodes } = options;
  const { refreshRuns, notify, setError } = options;
  const [starting, setStarting] = useState(false);
  const start = useCallback(async () => {
    if (workflowId === null || !parsed.ok) return;
    if (latest === null && !dirty) return;
    if (blocked !== null) {
      setError(FIELD_PROBLEM_MESSAGE);
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const prepared = await prepareRun({
        workflowId,
        latest,
        openedVersion,
        openedNodes,
        dirty,
        saveCurrent,
      });
      if (prepared === null) return;
      const triggerNode = firstTriggerId(prepared.nodes);
      const ref = await startRun(workflowId, {
        version: prepared.version,
        input: parsed.value,
        ...(triggerNode === null ? {} : { trigger_node: triggerNode }),
      });
      const kept = rememberSentInput(ref.run_id, parsed.value);
      if (!kept.ok) notify(kept.message, "danger");
      refreshRuns();
      navigate({
        kind: "workflow",
        id: workflowId,
        version: prepared.savedNow ? prepared.version : (openedVersion ?? prepared.version),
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
    blocked,
    saveCurrent,
  ]);
  return { starting, start };
}

interface ControlsOptions {
  readonly run: ReturnType<typeof useRun>;
  readonly runId: string | null;
  readonly refreshRuns: () => void;
  readonly setError: SetText;
}

function useRunControls(options: ControlsOptions) {
  const { run, runId, refreshRuns, setError } = options;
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
  return { busy, onCancel, onResume };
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
  controls: ReturnType<typeof useRunControls>,
): RunBarProps {
  const summary = run.state.detail?.summary;
  return {
    status: run.status,
    createdAt: summary?.created_at ?? null,
    updatedAt: summary?.updated_at ?? null,
    actions: availableActions(run.status, summary?.dbos_status ?? null),
    busy: controls.busy,
    onResume: () => void controls.onResume(),
  };
}

interface RunButtonsOptions {
  readonly runId: string | null;
  readonly status: RunButtonInput["status"];
  readonly latest: number | null;
  readonly dirty: boolean;
  readonly parsed: ReturnType<typeof parseRunInput>;
  readonly starting: boolean;
  readonly controls: ReturnType<typeof useRunControls>;
  readonly start: () => Promise<void>;
  readonly onEdit: () => void;
}

function buildRunButtons(options: RunButtonsOptions) {
  const { runId, status, latest, dirty, parsed, starting, controls, start, onEdit } = options;
  const shared = {
    status,
    latest,
    inputError: parsed.ok ? null : "The run input is not valid JSON.",
    starting,
    busy: controls.busy,
    onRun: () => void start(),
    onCancel: () => void controls.onCancel(),
    onEdit,
  };
  const runButton = buildRunButton({ ...shared, runMode: runId !== null, dirty });
  const runAgainButton =
    runId !== null && isTerminal(status)
      ? buildRunButton({ ...shared, runMode: false, dirty: false })
      : null;
  return { runButton, runAgainButton };
}

export function useRunMode(options: RunModeOptions) {
  const { workflowId, runId, dirty, blocked, openedVersion, latest, dispatch, notify } = options;
  const { refreshRuns, openedNodes, onEdit, saveCurrent } = options;
  const run = useRun(runId);
  const { state, status, setHumanIds } = run;
  const detail = state.detail;
  const version = detail?.summary.version ?? null;
  const shown = useRunWorkflow(workflowId, runId, version);
  const nodes = shown?.nodes;
  const input = useRunInput(workflowId, notify);
  const [error, setError] = useState<string | null>(null);
  useClearRefusal(blocked, setError);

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
    blocked,
    saveCurrent,
    refreshRuns,
    notify,
    setError,
  });
  const triggerIds = useMemo(
    () => new Set((nodes ?? []).filter((node) => node.kind === "trigger").map((node) => node.id)),
    [nodes],
  );
  const controls = useRunControls({ run, runId, refreshRuns, setError });
  const { repliesSent, reply } = useHumanReplies(runId, run);
  const runApi = useRunApi({ runId, run, triggerIds, repliesSent, reply });

  const { runButton, runAgainButton } = buildRunButtons({
    runId,
    status,
    latest,
    dirty,
    parsed,
    starting,
    controls,
    start,
    onEdit,
  });
  const runBar = buildRunBar(run, controls);
  return {
    input,
    runApi,
    runButton,
    runAgainButton,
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
  return { info: fetched.data, error: triggerLoadMessage(fetched.error), refresh: fetched.refetch };
}
