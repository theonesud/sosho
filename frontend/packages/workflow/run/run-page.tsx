import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasProbe } from "../../../shell/canvas/canvas-host";
import { navigate } from "../../../shell/frame/router";
import type { CardSpec } from "../../../shell/inspector/node-card";
import { messageOf } from "../../../shell/lib/message-of";
import { singleFlight } from "../../../shell/lib/single-flight";
import { type ToastApi, useToast } from "../../../shell/lib/toast";
import { stepIndex } from "../../../shell/tour/tour-model";
import { TourPlayer } from "../../../shell/tour/tour-player";
import { Callout } from "../../../shell/ui/callout";
import { PageState } from "../../../shell/ui/page-state";
import { ApiError, api, inputProblems } from "../api/client";
import { KINDS } from "../model/kinds";
import { marksOf } from "../model/problems";
import type { NodeType } from "../model/schema/workflow";
import { nodeLabel, withPathId } from "../model/workflow-ops";
import type { EditorAction, Selection } from "../parts/editor-state";
import { availableActions, pathNode } from "../parts/run-state";
import type { PanelStatus } from "../parts/status-badge";
import { useCollapse } from "../parts/use-collapse";
import { useSubs } from "../parts/use-subs";
import { wireValue } from "../parts/values";
import { type NodeLayout, type Placement, wiredKeys } from "../scene/layout";
import { useNodePositions, useScopedPositions } from "../scene/use-node-positions";
import { useWorkspace } from "../tabs/workspace-context";
import type { FrameActions } from "../view/frame-controls";
import { WorkflowView } from "../view/workflow-view";
import { failedPaths } from "./failed-tour";
import { Results } from "./results";
import { RunActions } from "./run-actions";
import { RunBar } from "./run-bar";
import { chipLabel, startNode, stopLine, tokensText } from "./run-facts";
import { RunNode } from "./run-node";
import { RunPanel } from "./run-panel";
import { attemptAt, labelScopes, scopeAt, statusAt } from "./scope-view";
import { useHistory } from "./use-detail";
import { useNotifyPermission, useRunNotice } from "./use-notice";
import { type RunView, useRun } from "./use-run";
import { useRunLayout } from "./use-run-layout";
import { type Target, useTarget } from "./use-target";
import { WireLabels } from "./wire-labels";

interface Props {
  readonly runId: string;
  readonly node: string | null;
  readonly name: string | null;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly onEditor: (workflowId: string, version: number) => void;
  readonly onOpenRun: (workflowId: string, runId: string) => void;
  readonly onOpenWorkflow: (workflowId: string) => void;
}

const PANEL_STATUS: Readonly<Record<string, PanelStatus>> = {
  running: "running",
  done: "succeeded",
  failed: "failed",
  stopped: "cancelled",
  cancelled: "cancelled",
};

type BodyProps = Props & { readonly target: Ready };

const NO_MARKS = marksOf([], { id: "", nodes: [], wires: [] });
const NO_UPDATES = {};
const NO_SOURCES = {};
const NO_UNDO = {
  canUndo: false,
  canRedo: false,
  onUndo: () => undefined,
  onRedo: () => undefined,
};

type Ready = Extract<Target, { kind: "ready" }>;

function useRerun(view: RunView, toast: ToastApi, select: (path: string) => void) {
  const latest = useRef(async (_path: string) => {});
  latest.current = async (path: string) => {
    const scope = scopeAt(view.state, path);
    if (scope.runId === null) return;
    try {
      await api.rerun(scope.runId, pathNode(path));
      view.reopen();
      view.refresh();
    } catch (error) {
      if (!(error instanceof ApiError)) {
        toast.danger(messageOf(error));
        return;
      }
      const inputs = inputProblems(error).map((item) => item.message);
      toast.warning(error.message, inputs.length > 0 ? { description: inputs.join(" ") } : {});
      select(path);
    }
  };
  const [guarded] = useState(() =>
    singleFlight(
      (path: string) => latest.current(path),
      () => {},
    ),
  );
  return guarded;
}

function stamp(iso: string | null): number | null {
  return iso === null ? null : Date.parse(iso);
}

function runStatus(status: string | null, waiting: boolean): PanelStatus | null {
  if (status === null) return null;
  if (status === "running" && waiting) return "waiting";
  return PANEL_STATUS[status] ?? null;
}

function useRunControls(runId: string, view: RunView, toast: ToastApi) {
  const [busy, setBusy] = useState(false);
  const { refresh, reopen } = view;
  const guarded = useCallback(
    async (task: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await task();
      } catch (caught) {
        toast.danger(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  const onCancel = useCallback(
    () =>
      guarded(async () => {
        await api.cancelRun(runId);
        refresh();
      }),
    [guarded, runId, refresh],
  );
  const onResume = useCallback(
    () =>
      guarded(async () => {
        await api.resumeRun(runId);
        reopen();
        refresh();
      }),
    [guarded, runId, reopen, refresh],
  );
  return { busy, onCancel, onResume };
}

function RunBody({ target, node, name, onRename, onEditor, onOpenRun, onOpenWorkflow }: BodyProps) {
  const { rootRunId, workflow } = target;
  const toast = useToast();
  const view = useRun(rootRunId);
  const start = startNode(target.prefix, node, target.failedNode);
  useEffect(() => {
    navigate(
      {
        kind: "workflow",
        id: target.workflowId,
        version: target.version,
        runId: rootRunId,
        node: start,
      },
      { replace: true, force: true },
    );
  }, [target.workflowId, target.version, rootRunId, start]);
  const { state, detail, requests, now } = view;
  const run = state.runs[rootRunId];
  const controls = useRunControls(rootRunId, view, toast);
  const panelStatus = runStatus(run?.status ?? null, requests.length > 0);
  const [selection, setSelection] = useState<Selection>(
    start ? { kind: "node", id: start } : { kind: "none" },
  );
  const [resultsOpen, setResultsOpen] = useState(false);
  const notify = useNotifyPermission();
  useRunNotice(panelStatus, name ?? target.name, rootRunId);
  const { refresh: refreshWorkflows } = useWorkspace();
  const seenStatus = useRef(panelStatus);
  useEffect(() => {
    if (seenStatus.current === panelStatus) return;
    seenStatus.current = panelStatus;
    void refreshWorkflows();
  }, [panelStatus, refreshWorkflows]);
  const answered = useRef(new Set<string>());
  useEffect(() => {
    const waiting = requests.find(
      (item) => item.run_id === rootRunId && !answered.current.has(item.id),
    );
    if (!waiting) return;
    answered.current.add(waiting.id);
    setSelection({ kind: "node", id: waiting.node_id });
  }, [requests, rootRunId]);
  const [tourAt, setTourAt] = useState<number | null>(null);
  const rerun = useRerun(view, toast, (id) => setSelection({ kind: "node", id }));
  const subs = useSubs(workflow);
  const collapse = useCollapse();
  const runLayout = useRunLayout(workflow, subs, collapse.collapsed);
  const scope = `${target.workflowId}@${target.version}`;
  const positions = useScopedPositions(scope);
  const { layout, settled, moves } = useNodePositions(runLayout, positions, scope);
  const dispatch = useCallback((action: EditorAction) => {
    if (action.type === "select") setSelection(action.selection);
  }, []);
  const labelOf = useCallback(
    (path: string) => {
      const found = layout.order.find((place) => place.path === path)?.node;
      return found ? nodeLabel(found) : "a removed node";
    },
    [layout],
  );
  const probe = useRef<CanvasProbe | null>(null);
  const centered = useRef(false);
  useEffect(() => {
    if (centered.current || node !== null || target.failedNode === null) return;
    const rect = layout.nodes.get(startNode([], target.failedNode, null) ?? "")?.rect;
    if (!rect) return;
    centered.current = true;
    probe.current?.centerOn(rect);
  }, [layout, node, target.failedNode]);
  const { scopes } = layout;
  const wired = useMemo(() => wiredKeys(scopes), [scopes]);
  const pinned = selection.kind === "wire" ? selection.id : null;
  const place =
    selection.kind === "node" ? layout.order.find((item) => item.path === selection.id) : undefined;
  const shown = place;
  const picked = shown?.node;
  const canRerun = (path: string, type: NodeType) => {
    const scope = scopeAt(state, path);
    return (
      scope.runId !== null &&
      scope.run?.status !== "running" &&
      KINDS[type].canRerun &&
      statusAt(state, path) !== "running" &&
      statusAt(state, path) !== "waiting"
    );
  };
  const usageOf = (id: string) =>
    detail?.history.filter((item) => item.node_id === id).at(-1)?.usage ?? null;
  const renderNode = (item: Placement, nodeLayout: NodeLayout, actions: FrameActions | null) => {
    const display = withPathId(item.node, item.path);
    const scope = layout.scopes[item.scope];
    const scopeRun = scopeAt(state, item.path);
    const inputValue = (port: string) => {
      const wire = scope?.workflow.wires.find(
        (w) => w.to_node === item.node.id && w.to_port === port,
      );
      return wire ? wireValue(wire, scopeRun.run) : item.node.fixed[port];
    };
    return (
      <RunNode
        key={item.path}
        node={display}
        layout={nodeLayout}
        status={statusAt(state, item.path)}
        attempt={attemptAt(state, item.path)}
        usage={item.depth === 0 ? usageOf(item.node.id) : null}
        now={now}
        selected={selection.kind === "node" && selection.id === item.path}
        runId={scopeRun.runId}
        actions={actions}
        wired={wired}
        inputValue={inputValue}
        onSelect={() => setSelection({ kind: "node", id: item.path })}
      />
    );
  };
  const canvasView = {
    renderNode,
    badges: (
      <WireLabels
        scopes={labelScopes(layout, state)}
        layout={layout}
        pinned={pinned}
        labelOf={labelOf}
        onPin={(id) => setSelection(id === null ? { kind: "none" } : { kind: "wire", id })}
      />
    ),
  };
  const pickedScope = shown ? scopeAt(state, shown.path) : null;
  const pickedId = shown ? pathNode(shown.path) : "";
  const pickedAttempt = shown ? attemptAt(state, shown.path) : undefined;
  const inner = useHistory(
    shown && shown.depth > 0 ? (pickedScope?.runId ?? null) : null,
    `${pickedAttempt?.status ?? ""}:${state.ended}`,
  );

  const failed = useMemo(
    () => failedPaths(layout.order, (path) => statusAt(state, path)),
    [layout, state],
  );
  const tourPath = tourAt === null ? null : (failed[tourAt % Math.max(failed.length, 1)] ?? null);
  const latestLayout = useRef(layout);
  latestLayout.current = layout;
  useEffect(() => {
    if (tourPath === null) return;
    setSelection({ kind: "node", id: tourPath });
    const rect = latestLayout.current.nodes.get(tourPath)?.rect;
    if (rect) probe.current?.centerOn(rect);
  }, [tourPath]);
  useEffect(() => {
    if (tourAt !== null && failed.length === 0) setTourAt(null);
  }, [tourAt, failed.length]);
  const card: CardSpec | null =
    picked && shown
      ? {
          id: shown.path,
          target: layout.nodes.get(shown.path)?.rect ?? null,
          onClose: () => setSelection({ kind: "none" }),
          children: (
            <RunPanel
              key={shown.path}
              node={picked}
              status={statusAt(state, shown.path)}
              attempts={pickedScope?.run?.nodes[pickedId] ?? []}
              history={
                shown.depth > 0
                  ? inner.history.filter((item) => item.node_id === pickedId)
                  : (detail?.history.filter((item) => item.node_id === pickedId) ?? [])
              }
              request={requests.find(
                (item) => item.node_id === pickedId && item.run_id === pickedScope?.runId,
              )}
              now={now}
              stopCode={detail?.stop_reason?.code ?? null}
              runInputs={shown.depth === 0 ? (detail?.run.inputs ?? {}) : {}}
              runOutputs={shown.depth === 0 ? (detail?.outputs ?? {}) : {}}
              onOpenRun={(id, runId) => onOpenRun(id, runId)}
              canRerun={canRerun(shown.path, picked.type)}
              onRerun={() => void rerun(shown.path)}
              onAnswered={view.refresh}
              onClose={() => setSelection({ kind: "none" })}
            />
          ),
        }
      : null;

  return (
    <WorkflowView
      mode="run"
      workflowId={target.workflowId}
      name={name ?? target.name}
      version={target.version}
      dirty={false}
      onRename={onRename}
      center={
        <RunBar
          status={panelStatus}
          createdAt={stamp(detail?.run.started_at ?? null)}
          updatedAt={stamp(detail?.run.finished_at ?? null)}
          chip={chipLabel(detail?.stop_reason?.code ?? null)}
          stop={stopLine(detail?.stop_reason ?? null)}
          tokens={tokensText(detail?.tokens ?? null)}
        />
      }
      undo={NO_UNDO}
      currentRunId={rootRunId}
      onOpenRun={(id) => onOpenRun(target.workflowId, id)}
      afterHistory={
        <RunActions
          status={panelStatus}
          actions={availableActions(panelStatus, detail?.dbos_status ?? null)}
          busy={controls.busy}
          notify={
            notify.permission === "default"
              ? "ask"
              : notify.permission === "granted"
                ? "on"
                : "blocked"
          }
          runAgain={{
            workflow,
            version: target.version,
            needsSave: false,
            save: async () => target.version,
            disabledReason:
              target.latest !== null && target.version !== target.latest
                ? "Open the editor to run the latest version."
                : null,
            onStarted: (id) => onOpenRun(target.workflowId, id),
            onRefused: () => undefined,
            onError: (message) => toast.danger(message),
          }}
          onCancel={() => void controls.onCancel()}
          onResume={() => void controls.onResume()}
          onEdit={() => onEditor(target.workflowId, target.version)}
          onResults={() => setResultsOpen(true)}
          onNotify={notify.ask}
        />
      }
      canvas={{
        viewKey: scope,
        workflow,
        layout,
        settled,
        marks: NO_MARKS,
        selection,
        updates: NO_UPDATES,
        sources: NO_SOURCES,
        dispatch,
        view: canvasView,
        probe,
        openBlock: null,
        onOpen: onOpenWorkflow,
        onToggleFrame: collapse.toggle,
        onMoveNode: moves,
        card,
      }}
      tour={
        tourAt === null ? null : (
          <TourPlayer
            index={tourAt}
            total={failed.length}
            label="Failed nodes"
            onStep={(delta) => setTourAt((at) => stepIndex(at ?? 0, delta, failed.length))}
            onClose={() => {
              setTourAt(null);
              setSelection({ kind: "none" });
            }}
          />
        )
      }
      notices={
        <>
          {failed.length > 0 && tourAt === null ? (
            <Callout
              tone="danger"
              title={`${failed.length} ${failed.length === 1 ? "node" : "nodes"} failed.`}
              action={
                <button type="button" className="link-button" onClick={() => setTourAt(0)}>
                  Tour failed nodes
                </button>
              }
            >
              Each step opens the record of one failed node.
            </Callout>
          ) : null}
          <Results
            runId={rootRunId}
            open={resultsOpen}
            outputs={detail?.outputs ?? {}}
            running={run?.status === "running"}
            onOpenChange={setResultsOpen}
          />
          {view.failure ? (
            <Callout tone="danger" title="Run data did not load.">
              {view.failure}
            </Callout>
          ) : null}
          {inner.failure ? (
            <Callout tone="danger" title="Node history did not load.">
              {inner.failure}
            </Callout>
          ) : null}
          {run?.status === "failed" && run.error ? (
            <Callout tone="danger" title="The run failed.">
              {run.error}
            </Callout>
          ) : null}
          {run?.status === "cancelled" ? (
            <Callout tone="warning" title="The run was cancelled by a person.">
              Nodes that did not finish show as not run. Resume the run to continue it.
            </Callout>
          ) : null}
          {run?.status === "stopped" ? (
            <Callout tone="warning" title="The run was stopped by a person.">
              Nodes that did not start show as not run.
            </Callout>
          ) : null}
        </>
      }
    />
  );
}

export function RunPage(props: Props) {
  const target = useTarget(props.runId);
  return (
    <PageState state={target} failedTitle="The run did not load.">
      {(ready) => <RunBody key={ready.rootRunId} {...props} target={ready} />}
    </PageState>
  );
}
