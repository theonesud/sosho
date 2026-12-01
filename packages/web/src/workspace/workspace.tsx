import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getCatalog, getVersion, getWorkflow, listWorkflows, useFetch } from "../api/client";
import type { Catalog, Issue, WorkflowDraft, WorkflowSummary } from "../api/schema";
import type { SelectApi, TriggerApi } from "../canvas/canvas";
import { Canvas } from "../canvas/canvas";
import { navigate, useRoute } from "../route";
import { useWaiting, waitingCount } from "../run/use-run";
import { baseVersionOf, useEditor } from "../state/editor";
import { isBlockMessage, liveBlockText } from "../state/field-problems";
import { issuesByNode, latestOfList, workflowIssues } from "../state/graph";
import { type NoteTone, useNote } from "../ui/note";
import { Callout, EmptyState } from "../ui/primitives";
import { useEditing } from "./editing";
import { Hud, WorkflowIssues } from "./hud";
import {
  type Conflict,
  conflictText,
  fingerprintOf,
  loadFailure,
  shownIssues,
  UNCHECKED,
} from "./issues";
import { usePanelCollapsed, useRunList, WorkflowPanel } from "./panel";
import { useProblemGate } from "./problem-gate";
import { useActions, useRunMode, useTriggerInfo, useValidation } from "./session";

const NO_ITEMS: readonly never[] = [];

function useWorkflowData(workflowId: string | null, routeVersion: number | null) {
  const id = workflowId ?? "";
  const summary = useFetch(
    workflowId === null ? null : (signal) => getWorkflow(id, signal),
    `summary:${id}`,
  );
  const summaryN = summary.data?.id === workflowId ? summary.data.latest_version : null;
  const openedN = routeVersion ?? summaryN;
  const opened = useFetch(
    workflowId === null || openedN === null ? null : (signal) => getVersion(id, openedN, signal),
    `opened:${id}:${openedN}`,
  );
  return { summary, opened, summaryN, openedN };
}

type Editor = ReturnType<typeof useEditor>;
type Data = ReturnType<typeof useWorkflowData>;
type Actions = ReturnType<typeof useActions>;
type WorkflowList = ReturnType<typeof useWorkflowList>;
type Route = ReturnType<typeof useRoute>;
type RunMode = ReturnType<typeof useRunMode>;

function useCatalog() {
  return useFetch(getCatalog, "catalog");
}

type CatalogFetch = ReturnType<typeof useCatalog>;

function useWorkflowList() {
  return useFetch(listWorkflows, "workflows");
}

interface SyncOptions {
  readonly route: Route;
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly loaded: boolean;
  readonly editor: Editor;
  readonly opened: Data["opened"]["data"];
  readonly listData: WorkflowList["data"];
  readonly clearIssues: () => void;
}

function useWorkspaceSync(options: SyncOptions): void {
  const { route, workflowId, runId, loaded, editor, opened, listData, clearIssues } = options;
  const { state, dispatch, load } = editor;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the workflow changes
  useEffect(() => {
    clearIssues();
  }, [workflowId, clearIssues]);

  useEffect(() => {
    if (workflowId === null || opened === null || opened.id !== workflowId) return;
    if (state.workflowId !== workflowId || state.baseVersion !== opened.version) {
      load(workflowId, opened);
    }
  }, [workflowId, opened, state.workflowId, state.baseVersion, load]);

  useEffect(() => {
    if (!loaded) return;
    if (runId) dispatch({ type: "enterRun", runId });
    else dispatch({ type: "exitRun" });
  }, [loaded, runId, dispatch]);

  useEffect(() => {
    if (route.kind !== "home" || listData === null) return;
    const recent = latestOfList(listData);
    if (recent !== null)
      navigate({ kind: "workflow", id: recent, version: null, runId: null }, { replace: true });
  }, [route.kind, listData]);
}

interface DerivedOptions {
  readonly editor: Editor;
  readonly workflowId: string | null;
  readonly loaded: boolean;
  readonly actions: Actions;
  readonly runId: string | null;
  readonly runMode: RunMode;
  readonly workflows: readonly WorkflowSummary[];
  readonly notify: (text: string) => void;
  readonly triggers: TriggerApi;
  readonly catalog: CatalogFetch;
}

function useDerived(options: DerivedOptions) {
  const { editor, workflowId, loaded, actions, runId, runMode, workflows, notify, triggers } =
    options;
  const { catalog } = options;
  const { state, dispatch } = editor;
  const editable = loaded && state.mode.kind === "edit";
  const checked = useValidation(workflowId, state.workflow, editable);
  const fingerprint = useMemo(() => fingerprintOf(state.workflow), [state.workflow]);
  const allIssues = shownIssues(checked, actions.refused, workflowId, fingerprint);
  const refusedIssues = shownIssues(UNCHECKED, actions.refused, workflowId, fingerprint);
  const issues = useMemo(() => issuesByNode(allIssues), [allIssues]);
  const general = useMemo(() => workflowIssues(allIssues), [allIssues]);
  const runInput = runMode.input;
  const edit = useEditing({
    state,
    dispatch,
    catalog: catalog.data,
    editable,
    runInput,
    workflowId,
    workflows,
    notify,
    triggers,
  });
  const display = runId !== null ? runMode.runShown : null;
  const empty = runId !== null && display === null;
  const nodes = empty ? NO_ITEMS : (display?.nodes ?? state.workflow.nodes);
  const edges = empty ? NO_ITEMS : (display?.edges ?? state.workflow.edges ?? []);
  const catalogError = catalog.error?.message ?? null;
  const retryCatalog = catalog.refetch;
  return { issues, general, catalogError, retryCatalog, refusedIssues, edit, nodes, edges };
}

function useRefresh(list: WorkflowList, data: Data): () => void {
  const { refetch: refetchList } = list;
  const { refetch: refetchSummary } = data.summary;
  return useCallback(() => {
    refetchList();
    refetchSummary();
  }, [refetchList, refetchSummary]);
}

function useLatestVersion(workflowId: string | null, summaryN: number | null) {
  const [top, setTop] = useState<{ readonly id: string; readonly version: number } | null>(null);
  const saved = top !== null && top.id === workflowId ? top.version : 0;
  const latest = Math.max(summaryN ?? 0, saved);
  const remember = useCallback(
    (version: number) => {
      if (workflowId !== null) setTop({ id: workflowId, version });
    },
    [workflowId],
  );
  return { latest: latest === 0 ? null : latest, remember };
}

interface WorkflowActionsOptions {
  readonly editor: Editor;
  readonly blocked: string | null;
  readonly workflowId: string | null;
  readonly list: WorkflowList;
  readonly data: Data;
  readonly remember: (version: number) => void;
  readonly refresh: () => void;
}

function useWorkflowActions(options: WorkflowActionsOptions) {
  const { editor, blocked, workflowId, list, data, remember, refresh } = options;
  const { state, dispatch } = editor;
  const onSaved = useCallback(
    (version: number, saved: WorkflowDraft) => {
      remember(version);
      dispatch({ type: "markSaved", version, saved });
      if (workflowId !== null) {
        navigate({ kind: "workflow", id: workflowId, version, runId: null });
      }
    },
    [dispatch, remember, workflowId],
  );
  const actions = useActions({
    workflowId,
    workflow: state.workflow,
    summaries: list.data ?? NO_ITEMS,
    baseVersion: baseVersionOf(state),
    openedVersion: data.openedN,
    blocked,
    onSaved,
    refresh,
  });
  const { gone } = actions;
  const listData = useMemo(
    () => (list.data === null ? null : list.data.filter((item) => !gone.includes(item.id))),
    [list.data, gone],
  );
  return { actions, listData };
}

interface WorkspaceRunModeOptions {
  readonly editor: Editor;
  readonly blocked: string | null;
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly routeVersion: number | null;
  readonly latest: number | null;
  readonly data: Data;
  readonly refreshRuns: () => void;
  readonly saveCurrent: () => Promise<number | null>;
  readonly notify: (text: string) => void;
}

function useWorkspaceRunMode(options: WorkspaceRunModeOptions) {
  const {
    editor,
    blocked,
    workflowId,
    runId,
    routeVersion,
    latest,
    data,
    refreshRuns,
    saveCurrent,
    notify,
  } = options;
  return useRunMode({
    workflowId,
    runId,
    dirty: editor.dirty,
    blocked,
    openedVersion: data.openedN,
    latest,
    onEdit: () =>
      workflowId === null
        ? undefined
        : navigate({ kind: "workflow", id: workflowId, version: routeVersion, runId: null }),
    dispatch: editor.dispatch,
    refreshRuns,
    openedNodes: data.opened.data?.nodes ?? NO_ITEMS,
    saveCurrent,
    notify,
  });
}

function useSources(route: Route) {
  const workflowId = route.kind === "workflow" ? route.id : null;
  const routeVersion = route.kind === "workflow" ? route.version : null;
  const runId = route.kind === "workflow" || route.kind === "home" ? route.runId : null;
  const list = useWorkflowList();
  const data = useWorkflowData(workflowId, routeVersion);
  const { latest, remember } = useLatestVersion(workflowId, data.summaryN);
  const runList = useRunList();
  const refresh = useRefresh(list, data);
  const triggers = useTriggerInfo(workflowId, latest);
  return {
    workflowId,
    routeVersion,
    runId,
    list,
    data,
    latest,
    remember,
    runList,
    refresh,
    triggers,
  };
}

function useProblemNode(editor: Editor, catalog: Catalog | null) {
  const { state, dispatch } = editor;
  const { blocked, firstNodeId } = useProblemGate(state.workflow, state.problems, catalog);
  const openProblemNode =
    firstNodeId === null ? null : () => dispatch({ type: "selectNodes", ids: [firstNodeId] });
  return { blocked, openProblemNode };
}

function useActionsWithSync(
  route: Route,
  editor: Editor,
  sources: ReturnType<typeof useSources>,
  blocked: string | null,
  loaded: boolean,
) {
  const { workflowId, runId, list, data } = sources;
  const { actions, listData } = useWorkflowActions({
    editor,
    blocked,
    workflowId,
    list,
    data,
    remember: sources.remember,
    refresh: sources.refresh,
  });
  useWorkspaceSync({
    route,
    workflowId,
    runId,
    loaded,
    editor,
    opened: data.opened.data,
    listData,
    clearIssues: actions.clearIssues,
  });
  return { actions, listData };
}

function useWorkspace() {
  const route = useRoute();
  const { note, tone, notify } = useNote();
  const editor = useEditor(notify);
  const { state } = editor;
  const sources = useSources(route);
  const catalog = useCatalog();
  const { blocked, openProblemNode } = useProblemNode(editor, catalog.data);
  const { workflowId, routeVersion, runId, data, latest, runList, triggers } = sources;
  const loaded =
    workflowId !== null && state.workflowId === workflowId && state.baseVersion === data.openedN;
  const { actions, listData } = useActionsWithSync(route, editor, sources, blocked, loaded);
  const summaryName = data.summary.data?.id === workflowId ? data.summary.data.name : null;
  const runMode = useWorkspaceRunMode({
    editor,
    blocked,
    workflowId,
    runId,
    routeVersion,
    latest,
    data,
    refreshRuns: runList.refetch,
    saveCurrent: () => actions.save(summaryName ?? state.workflow.name),
    notify,
  });
  const derived = useDerived({
    editor,
    workflowId,
    loaded,
    actions,
    runId,
    runMode,
    workflows: listData ?? NO_ITEMS,
    notify,
    triggers,
    catalog,
  });
  return {
    ...derived,
    blocked,
    openProblemNode,
    ...sources,
    note,
    noteTone: tone,
    editor,
    actions,
    loaded,
    summaryName,
    runMode,
  };
}

type Model = ReturnType<typeof useWorkspace>;

function EmptyWorkspace() {
  return (
    <div className="cv-empty">
      <p className="muted">Select a workflow in the list, or create one.</p>
    </div>
  );
}

function MissingWorkflow() {
  return (
    <div className="cv-empty">
      <EmptyState
        icon="workflow"
        title="Workflow not found"
        action={
          <Button data-variant="secondary" onClick={() => navigate({ kind: "home", runId: null })}>
            Go to workflows
          </Button>
        }
      >
        This workflow does not exist or was deleted.
      </EmptyState>
    </div>
  );
}

interface BoxToolProps {
  readonly boxTool: boolean;
  readonly onBoxTool: (on: boolean) => void;
}

function WorkflowHud({
  model,
  boxTool,
  onBoxTool,
}: BoxToolProps & {
  readonly model: Model;
}) {
  const { editor, data, summaryName } = model;
  const { state, dirty } = editor;
  const name = summaryName ?? state.workflow.name;
  const editing = state.mode.kind === "edit";
  return (
    <Hud
      name={name}
      version={data.openedN}
      dirty={dirty}
      runMode={!editing}
      onRename={model.actions.rename}
      runButton={model.runMode.runButton}
      runAgainButton={model.runMode.runAgainButton}
      runBar={model.runMode.runBar}
      tools={{
        canUndo: editing && state.past.length > 0,
        canRedo: editing && state.future.length > 0,
        onUndo: () => model.editor.dispatch({ type: "undo" }),
        onRedo: () => model.editor.dispatch({ type: "redo" }),
        edit: model.edit,
        boxTool,
        onBoxTool,
      }}
    />
  );
}

interface WorkspaceMainProps {
  readonly model: Model;
  readonly boxTool: boolean;
  readonly onBoxTool: (on: boolean) => void;
}

function WorkspaceMain({ model, boxTool, onBoxTool }: WorkspaceMainProps) {
  const { editor, data, actions, workflowId, loaded } = model;
  const { state, dispatch } = editor;
  const select = useMemo<SelectApi>(
    () => ({
      set: (selection) => dispatch({ type: "select", selection }),
      toggle: (id) => dispatch({ type: "toggleNode", id }),
      many: (ids) => dispatch({ type: "selectNodes", ids }),
    }),
    [dispatch],
  );
  const failure = loadFailure(data.summary.error, data.opened.error);
  if (workflowId !== null && failure.missing) {
    return (
      <main className="workspace-canvas">
        <MissingWorkflow />
      </main>
    );
  }
  return (
    <main className="workspace-canvas">
      {workflowId === null ? (
        <EmptyWorkspace />
      ) : (
        <>
          <Canvas
            key={workflowId}
            nodes={loaded ? model.nodes : NO_ITEMS}
            edges={loaded ? model.edges : NO_ITEMS}
            selection={state.selection}
            select={select}
            boxTool={boxTool}
            edit={model.edit}
            invalid={model.issues}
            {...(model.runMode.runApi ? { run: model.runMode.runApi } : {})}
          />
          {loaded ? <WorkflowHud model={model} boxTool={boxTool} onBoxTool={onBoxTool} /> : null}
        </>
      )}
      <Notices
        loadError={failure.message}
        noVersion={data.summary.data?.id === workflowId && data.summaryN === null}
        actionError={liveBlockText(actions.error ?? model.runMode.runError, model.blocked)}
        issues={model.refusedIssues}
        general={model.general}
        catalogError={model.catalogError}
        onRetryCatalog={model.retryCatalog}
        onOpenNode={model.openProblemNode}
        conflict={actions.conflict}
        onReload={actions.reload}
        note={model.note}
        noteTone={model.noteTone}
      />
    </main>
  );
}

export function Workspace() {
  const model = useWorkspace();
  const { list, data, actions, workflowId } = model;
  const waiting = useWaiting();
  const [collapsed, setCollapsed] = usePanelCollapsed();
  const [boxTool, setBoxTool] = useState(false);
  return (
    <div className="workspace" data-panel={collapsed ? "collapsed" : "open"}>
      <WorkflowPanel
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        onRename={actions.renameById}
        onRemove={actions.remove}
        list={list}
        activeId={workflowId}
        openedVersion={data.openedN}
        waitingCount={waitingCount(waiting)}
        runList={model.runList}
        activeRunId={model.runId}
        busy={actions.busy}
        onRetry={list.refetch}
        onNew={actions.createNew}
        onImport={actions.importWorkflow}
        onDuplicate={actions.duplicate}
      />
      <WorkspaceMain model={model} boxTool={boxTool} onBoxTool={setBoxTool} />
    </div>
  );
}

interface NoticesProps {
  readonly loadError: string | null;
  readonly noVersion: boolean;
  readonly actionError: string | null;
  readonly issues: readonly { readonly code: string; readonly message: string }[];
  readonly general: readonly Issue[];
  readonly catalogError: string | null;
  readonly onRetryCatalog: () => void;
  readonly onOpenNode: (() => void) | null;
  readonly conflict: Conflict | null;
  readonly onReload: () => void;
  readonly note: string | null;
  readonly noteTone: NoteTone;
}

function ActionCallout({ text, onOpenNode }: { text: string; onOpenNode: (() => void) | null }) {
  const block = isBlockMessage(text);
  return (
    <Callout
      tone="danger"
      title={block ? "Fix the invalid field" : "Request failed"}
      action={
        onOpenNode !== null && block ? (
          <Button data-variant="secondary" onClick={onOpenNode}>
            Open node
          </Button>
        ) : undefined
      }
    >
      {text}
    </Callout>
  );
}

function StateCallouts(props: NoticesProps) {
  const { catalogError, onRetryCatalog, conflict, onReload, noVersion, issues } = props;
  return (
    <>
      {catalogError === null ? null : (
        <Callout
          tone="danger"
          title="Node catalog failed to load"
          action={
            <Button data-variant="secondary" onClick={onRetryCatalog}>
              Retry
            </Button>
          }
        >
          {catalogError}
        </Callout>
      )}
      {conflict === null ? null : (
        <Callout
          tone="warning"
          title="Newer version exists"
          action={
            <Button data-variant="secondary" onClick={onReload}>
              Reload latest
            </Button>
          }
        >
          {conflictText(conflict)}
        </Callout>
      )}
      {noVersion ? (
        <Callout tone="warning" title="No saved version">
          This workflow has no version yet.
        </Callout>
      ) : null}
      {issues.length > 0 ? (
        <Callout tone="danger" title="Save refused">
          {issues.map((issue) => issue.message).join(" ")}
        </Callout>
      ) : null}
    </>
  );
}

function Notices(props: NoticesProps) {
  const { loadError, noVersion, actionError, issues, general, conflict } = props;
  const { catalogError, onOpenNode, note, noteTone } = props;
  const text = loadError ?? actionError;
  if (
    text === null &&
    !noVersion &&
    issues.length === 0 &&
    general.length === 0 &&
    catalogError === null &&
    note === null &&
    conflict === null
  ) {
    return null;
  }
  return (
    <div className="hud-notice">
      <WorkflowIssues issues={general} />
      {note === null ? null : (
        <p className="hud-quiet" role="status" data-tone={noteTone}>
          {note}
        </p>
      )}
      {text !== null && text !== undefined ? (
        <ActionCallout text={text} onOpenNode={onOpenNode} />
      ) : null}
      <StateCallouts {...props} />
    </div>
  );
}
