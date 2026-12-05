import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { useShell } from "../../../shell/frame/shell-context";
import { useFetch } from "../../../shell/lib/use-fetch";
import { api } from "../api/client";
import { isRoute, type Route } from "../model/route";
import type { WorkflowSummary } from "../model/schema/workflow";
import { useWorkflowActions } from "./actions";
import { latestOfList } from "./ids";
import { type RunListModel, useRunList } from "./run-list";
import { useWaiting } from "./waiting";

const NO_ITEMS: readonly WorkflowSummary[] = [];

type ListState = ReturnType<typeof useFetch<WorkflowSummary[]>>;

export interface WorkspaceModel {
  readonly route: Route;
  readonly list: ListState;
  readonly runList: RunListModel;
  readonly waiting: ReadonlySet<string>;
  readonly actions: ReturnType<typeof useWorkflowActions>;
  readonly items: readonly WorkflowSummary[] | null;
  readonly summary: WorkflowSummary | null;
  readonly missing: boolean;
  readonly workflowId: string | null;
  readonly runId: string | null;
  readonly refresh: () => void;
}

const WorkspaceContext = createContext<WorkspaceModel | null>(null);

export function useWorkspace(): WorkspaceModel {
  const model = useContext(WorkspaceContext);
  if (model === null) throw new Error("useWorkspace needs a WorkspaceProvider");
  return model;
}

export function WorkspaceProvider({ children }: { readonly children: ReactNode }) {
  const current = useRoute();
  const route: Route = isRoute(current) ? current : { kind: "home", runId: null };
  const { setError } = useShell();
  const list = useFetch(() => api.listWorkflows(), "workflows");
  const runList = useRunList();
  const waiting = useWaiting();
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
  const { gone, error } = actions;
  const items = useMemo(
    () => (list.data === null ? null : list.data.filter((item) => !gone.includes(item.id))),
    [list.data, gone],
  );
  useEffect(() => setError(error), [error, setError]);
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
  const model: WorkspaceModel = {
    route,
    list,
    runList,
    waiting,
    actions,
    items,
    summary,
    missing,
    workflowId,
    runId,
    refresh,
  };
  return <WorkspaceContext.Provider value={model}>{children}</WorkspaceContext.Provider>;
}
