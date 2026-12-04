import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, api, inputProblems } from "../api/client";
import type { Workflow } from "../api/schema";
import { Canvas } from "../editor/canvas";
import { layoutGraph } from "../layout/layout";
import { marksOf } from "../problems/marks";
import { routeHash } from "../route";
import type { EditorAction, Selection } from "../state/editor-state";
import { nodeLabel } from "../state/workflow-ops";
import { Callout } from "../ui/callout";
import { RunNode } from "./run-node";
import { type RerunNotice, RunPanel } from "./run-panel";
import { latestAttempt, statusOf } from "./run-state";
import { RunToolbar } from "./run-toolbar";
import { shapeOf } from "./shape";
import { type RunView, useRun } from "./use-run";
import { type Target, useTarget } from "./use-target";
import { wireValue } from "./values";
import { WireLabels } from "./wire-labels";

interface Props {
  readonly runId: string;
  readonly node: string | null;
  readonly onEditor: (workflowId: string) => void;
  readonly onOpenRun: (workflowId: string, runId: string) => void;
}

const NO_MARKS = marksOf([], { id: "", nodes: [], wires: [] });
const NO_UPDATES = {};

type Ready = Extract<Target, { kind: "ready" }>;

function useRerun(view: RunView, runId: string, select: (nodeId: string) => void) {
  const [notice, setNotice] = useState<{ nodeId: string; value: RerunNotice } | null>(null);
  const rerun = useCallback(
    async (nodeId: string) => {
      setNotice(null);
      try {
        await api.rerun(runId, nodeId);
        view.reopen();
        view.refresh();
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const inputs = inputProblems(error).map((item) => item.message);
        setNotice({ nodeId, value: { message: error.message, inputs } });
        select(nodeId);
      }
    },
    [view, runId, select],
  );
  return { notice, rerun };
}

function RunBody({ target, node, onEditor, onOpenRun }: Props & { readonly target: Ready }) {
  const { rootRunId, workflow } = target;
  const view = useRun(rootRunId);
  useEffect(() => {
    const expected = routeHash({ kind: "run", id: target.workflowId, runId: rootRunId, node });
    if (window.location.hash !== expected) window.history.replaceState(null, "", expected);
  }, [target.workflowId, rootRunId, node]);
  const { state, detail, requests, now } = view;
  const run = state.runs[rootRunId];
  const [selection, setSelection] = useState<Selection>(
    node ? { kind: "node", id: node } : { kind: "none" },
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { notice, rerun } = useRerun(view, rootRunId, (id) => setSelection({ kind: "node", id }));
  const toggle = useCallback(
    (key: string) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  const shapes = useMemo(
    () =>
      new Map(
        workflow.nodes.map((item) => [
          item.id,
          shapeOf(item, latestAttempt(run, item.id), expanded),
        ]),
      ),
    [workflow.nodes, run, expanded],
  );
  const layout = useMemo(() => layoutGraph(workflow, new Map(), shapes), [workflow, shapes]);
  const dispatch = useCallback((action: EditorAction) => {
    if (action.type === "select") setSelection(action.selection);
  }, []);
  const labelOf = useCallback(
    (id: string) => {
      const found = workflow.nodes.find((item) => item.id === id);
      return found ? nodeLabel(found) : "a removed node";
    },
    [workflow.nodes],
  );
  const wired = useMemo(() => wiredSet(workflow), [workflow]);
  const usageOf = (id: string) =>
    detail?.history.filter((item) => item.node_id === id).at(-1)?.usage ?? null;
  const inputValue = (id: string) => (port: string) => {
    const wire = workflow.wires.find((w) => w.to_node === id && w.to_port === port);
    const fixed = workflow.nodes.find((n) => n.id === id)?.fixed[port];
    return wire ? wireValue(wire, run) : fixed;
  };
  const pinned = selection.kind === "wire" ? selection.id : null;
  const picked =
    selection.kind === "node" ? workflow.nodes.find((n) => n.id === selection.id) : undefined;
  const canRerun = (id: string, type: string) =>
    type !== "start" && statusOf(run, id) !== "running" && statusOf(run, id) !== "waiting";

  const canvasView = {
    renderNode: (
      item: Workflow["nodes"][number],
      nodeLayout: Parameters<typeof RunNode>[0]["layout"],
    ) => (
      <RunNode
        key={item.id}
        node={item}
        layout={nodeLayout}
        status={statusOf(run, item.id)}
        attempt={latestAttempt(run, item.id)}
        usage={usageOf(item.id)}
        now={now}
        selected={selection.kind === "node" && selection.id === item.id}
        expanded={expanded}
        canRerun={canRerun(item.id, item.type)}
        wired={wired}
        inputValue={inputValue(item.id)}
        onSelect={() => setSelection({ kind: "node", id: item.id })}
        onToggle={toggle}
        onRerun={() => void rerun(item.id)}
      />
    ),
    badges: (
      <WireLabels
        wires={workflow.wires}
        layout={layout}
        run={run}
        pinned={pinned}
        labelOf={labelOf}
        onPin={(id) => setSelection(id === null ? { kind: "none" } : { kind: "wire", id })}
      />
    ),
  };

  return (
    <div className="editor run-view">
      <RunToolbar
        name={target.name}
        workflow={workflow}
        workflowId={target.workflowId}
        runId={rootRunId}
        version={target.version}
        latest={target.latest}
        status={run?.status ?? null}
        onEditor={() => onEditor(target.workflowId)}
        onOpenRun={(id) => onOpenRun(target.workflowId, id)}
      />
      <Canvas
        workflow={workflow}
        layout={layout}
        marks={NO_MARKS}
        selection={selection}
        updates={NO_UPDATES}
        dispatch={dispatch}
        view={canvasView}
      />
      <div className="panel-slot" data-open={picked ? "" : undefined} inert={!picked}>
        {picked ? (
          <RunPanel
            key={picked.id}
            node={picked}
            status={statusOf(run, picked.id)}
            attempts={run?.nodes[picked.id] ?? []}
            history={detail?.history.filter((item) => item.node_id === picked.id) ?? []}
            request={requests.find(
              (item) => item.node_id === picked.id && item.run_id === rootRunId,
            )}
            now={now}
            notice={notice?.nodeId === picked.id ? notice.value : null}
            canRerun={canRerun(picked.id, picked.type)}
            onRerun={() => void rerun(picked.id)}
            onAnswered={view.refresh}
            onClose={() => setSelection({ kind: "none" })}
          />
        ) : null}
      </div>
      <div className="notices" role="status">
        {view.failure ? (
          <Callout tone="danger" title="Run data did not load.">
            {view.failure}
          </Callout>
        ) : null}
        {run?.status === "failed" && run.error ? (
          <Callout tone="danger" title="The run failed.">
            {run.error}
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

function wiredSet(workflow: Workflow): ReadonlySet<string> {
  return new Set(
    workflow.wires.flatMap((w) => [
      `in:${w.to_node}:${w.to_port}`,
      `out:${w.from_node}:${w.from_port}`,
    ]),
  );
}

export function RunPage(props: Props) {
  const target = useTarget(props.runId);
  if (target.kind === "loading") return <p className="page-note">Loading</p>;
  if (target.kind === "failed") {
    return (
      <div className="page-note">
        <Callout tone="danger" title="The run did not load.">
          {target.message}
        </Callout>
      </div>
    );
  }
  return <RunBody key={target.rootRunId} {...props} target={target} />;
}
