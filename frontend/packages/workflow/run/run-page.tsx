import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import { messageOf } from "../../../shell/lib/message-of";
import { singleFlight } from "../../../shell/lib/single-flight";
import { type ToastApi, useToast } from "../../../shell/lib/toast";
import { Callout } from "../../../shell/ui/callout";
import { PageState } from "../../../shell/ui/page-state";
import { ApiError, api, inputProblems } from "../api/client";
import { Canvas } from "../editor/canvas";
import { KINDS } from "../model/kinds";
import { marksOf } from "../model/problems";
import type { NodeType } from "../model/schema/workflow";
import { nodeLabel, withPathId } from "../model/workflow-ops";
import type { EditorAction, Selection } from "../parts/editor-state";
import type { FrameActions } from "../parts/frame-controls";
import { RunHistory } from "../parts/history";
import { HudTools } from "../parts/hud-tools";
import { RunButton, runButtonView } from "../parts/run-button";
import { availableActions, pathNode } from "../parts/run-state";
import { RunControl } from "../parts/start-dialog";
import type { PanelStatus } from "../parts/status-badge";
import { useCollapse } from "../parts/use-collapse";
import { useSubs } from "../parts/use-subs";
import { wireValue } from "../parts/values";
import { type NodeLayout, type Placement, wiredKeys } from "../scene/layout";
import { useNodePositions, useScopedPositions } from "../scene/use-node-positions";
import { RunBar } from "./run-bar";
import { RunNode } from "./run-node";
import { RunPanel } from "./run-panel";
import { attemptAt, labelScopes, scopeAt, selectedPath, statusAt } from "./scope-view";
import { useHistory } from "./use-detail";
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
  const start = selectedPath(target.prefix, node);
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
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const rerun = useRerun(view, toast, (id) => setSelection({ kind: "node", id }));
  const toggle = useCallback(
    (key: string) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  const subs = useSubs(workflow);
  const collapse = useCollapse();
  const runLayout = useRunLayout(workflow, state, expanded, subs, collapse.collapsed);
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
  const { scopes } = layout;
  const wired = useMemo(() => wiredKeys(scopes), [scopes]);
  const pinned = selection.kind === "wire" ? selection.id : null;
  const place =
    selection.kind === "node" ? layout.order.find((item) => item.path === selection.id) : undefined;
  const lastPlace = useRef<Placement | undefined>(undefined);
  if (place) lastPlace.current = place;
  const shown = place ?? lastPlace.current;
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
        expanded={expanded}
        canRerun={canRerun(item.path, item.node.type)}
        runId={scopeRun.runId}
        actions={actions}
        wired={wired}
        inputValue={inputValue}
        onSelect={() => setSelection({ kind: "node", id: item.path })}
        onToggle={toggle}
        onRerun={() => void rerun(item.path)}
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

  return (
    <div className="editor run-view">
      <Hud
        label="Workflow"
        name={name ?? target.name}
        version={target.version}
        dirty={false}
        readOnlyName
        onRename={onRename}
        lead={
          <RunBar
            status={panelStatus}
            createdAt={stamp(detail?.run.started_at ?? null)}
            updatedAt={stamp(detail?.run.finished_at ?? null)}
            actions={availableActions(panelStatus, detail?.dbos_status ?? null)}
            busy={controls.busy}
            onResume={() => void controls.onResume()}
          />
        }
        tools={
          <HudTools
            runMode
            canUndo={false}
            canRedo={false}
            onUndo={() => undefined}
            onRedo={() => undefined}
            editable={false}
          />
        }
        actions={
          <>
            <RunHistory
              workflowId={target.workflowId}
              currentRunId={rootRunId}
              disabled={false}
              onOpen={(id) => onOpenRun(target.workflowId, id)}
            />
            <RunButton
              view={runButtonView({
                runMode: true,
                status: panelStatus,
                busy: controls.busy,
                needsSave: false,
                blocked: null,
                starting: false,
              })}
              starting={false}
              onClick={() => {
                if (availableActions(panelStatus).cancel) void controls.onCancel();
                else onEditor(target.workflowId, target.version);
              }}
            />
            <RunControl
              workflow={workflow}
              version={target.version}
              needsSave={false}
              save={async () => target.version}
              disabledReason={
                target.latest !== null && target.version !== target.latest
                  ? "Open the editor to run the latest version."
                  : null
              }
              onStarted={(id) => onOpenRun(target.workflowId, id)}
              onRefused={() => undefined}
              onError={(message) => toast.danger(message)}
            />
          </>
        }
      />
      <Canvas
        viewKey={scope}
        workflow={workflow}
        layout={layout}
        settled={settled}
        marks={NO_MARKS}
        selection={selection}
        updates={NO_UPDATES}
        dispatch={dispatch}
        view={canvasView}
        openBlock={null}
        onOpen={onOpenWorkflow}
        onToggleFrame={collapse.toggle}
        onMoveNode={moves}
      />
      <div className="panel-slot" data-open={place ? "" : undefined} inert={!place}>
        {picked && shown ? (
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
            canRerun={canRerun(shown.path, picked.type)}
            onRerun={() => void rerun(shown.path)}
            onAnswered={view.refresh}
            onClose={() => setSelection({ kind: "none" })}
          />
        ) : null}
      </div>
      <div className="notices">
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
      </div>
    </div>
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
