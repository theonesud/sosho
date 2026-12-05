import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { WorkflowSummary } from "../api/schema";
import { useFetch } from "../api/use-fetch";
import { EditorPage } from "../editor/editor-page";
import { navigate, type Route, useRoute } from "../route";
import { RunPage } from "../run/run-page";
import { Callout } from "../ui/callout";
import { useNote } from "../ui/note";
import { EmptyState } from "../ui/primitives";
import { useWorkflowActions } from "./actions";
import { latestOfList } from "./ids";
import { WorkflowPanel } from "./panel";
import { usePanelCollapsed, useRunList } from "./run-list";
import { useWaiting } from "./waiting";

const NO_ITEMS: readonly WorkflowSummary[] = [];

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

function EmptyWorkspace() {
  return (
    <div className="cv-empty">
      <p className="muted">Select a workflow in the list, or create one.</p>
    </div>
  );
}

interface MainProps {
  readonly route: Extract<Route, { kind: "workflow" }>;
  readonly name: string | null;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly refresh: () => void;
  readonly notify: (text: string, tone?: "info" | "danger") => void;
}

function WorkflowMain({ route, name, onRename, refresh, notify }: MainProps) {
  const [boxTool, setBoxTool] = useState(false);
  const open = (id: string) =>
    navigate({ kind: "workflow", id, version: null, runId: null, node: null });
  const shared = { name, boxTool, onBoxTool: setBoxTool, onRename, notify };
  if (route.runId !== null) {
    return (
      <RunPage
        key={route.runId}
        {...shared}
        runId={route.runId}
        node={route.node}
        onEditor={(id, version) =>
          navigate({ kind: "workflow", id, version, runId: null, node: null })
        }
        onOpenRun={(id, runId) =>
          navigate({ kind: "workflow", id, version: null, runId, node: null })
        }
        onOpenWorkflow={open}
      />
    );
  }
  return (
    <EditorPage
      key={route.id}
      {...shared}
      workflowId={route.id}
      version={route.version}
      onSaved={refresh}
      onOpenRun={(runId) =>
        navigate({ kind: "workflow", id: route.id, version: null, runId, node: null })
      }
      onOpenWorkflow={open}
    />
  );
}

export function Workspace() {
  const route = useRoute();
  const { note, tone, notify } = useNote();
  const list = useFetch(() => api.listWorkflows(), "workflows");
  const runList = useRunList();
  const waiting = useWaiting();
  const [collapsed, setCollapsed] = usePanelCollapsed();
  const { refetch: refetchList } = list;
  const { refetch: refetchRuns } = runList;
  const refresh = useCallback(() => {
    refetchList();
    refetchRuns();
  }, [refetchList, refetchRuns]);
  const workflowId = route.kind === "workflow" ? route.id : null;
  const runId = route.kind === "workflow" || route.kind === "home" ? route.runId : null;
  const actions = useWorkflowActions({
    workflowId,
    summaries: list.data ?? NO_ITEMS,
    refresh,
  });
  const { gone } = actions;
  const items = useMemo(
    () => (list.data === null ? null : list.data.filter((item) => !gone.includes(item.id))),
    [list.data, gone],
  );
  useEffect(() => {
    if (route.kind !== "home" || items === null) return;
    const recent = latestOfList(items);
    if (recent !== null) {
      navigate(
        { kind: "workflow", id: recent, version: null, runId: null, node: null },
        { replace: true },
      );
    }
  }, [route.kind, items]);
  useEffect(() => {
    if (runId !== null) refetchRuns();
  }, [runId, refetchRuns]);
  const summary = items?.find((item) => item.id === workflowId) ?? null;
  const missing = workflowId !== null && runId === null && items !== null && summary === null;
  return (
    <div className="workspace" data-panel={collapsed ? "collapsed" : "open"}>
      <WorkflowPanel
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        onRename={actions.renameById}
        onRemove={actions.remove}
        list={{ ...list, ...(items === null ? {} : { data: items }) } as typeof list}
        activeId={workflowId}
        openedVersion={route.kind === "workflow" ? route.version : null}
        waiting={waiting}
        runList={runList}
        activeRunId={runId}
        busy={actions.busy}
        onRetry={list.refetch}
        onNew={actions.createNew}
        onImport={actions.importWorkflow}
        onDuplicate={actions.duplicate}
      />
      <main className="workspace-canvas">
        {route.kind !== "workflow" ? <EmptyWorkspace /> : null}
        {missing ? <MissingWorkflow /> : null}
        {route.kind === "workflow" && !missing && items !== null ? (
          <WorkflowMain
            route={route}
            name={summary?.name ?? null}
            onRename={actions.rename}
            refresh={refresh}
            notify={notify}
          />
        ) : null}
        {note !== null || actions.error !== null ? (
          <div className="hud-notice">
            {note === null ? null : (
              <p className="hud-quiet" role="status" data-tone={tone}>
                {note}
              </p>
            )}
            {actions.error === null ? null : (
              <Callout tone="danger" title="Request failed">
                {actions.error}
              </Callout>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
