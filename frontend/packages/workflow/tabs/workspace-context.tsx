import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { useToast } from "../../../shell/lib/toast";
import { useFetch } from "../../../shell/lib/use-fetch";
import { api } from "../api/client";
import { isRoute, type Route } from "../model/route";
import type { WorkflowSummary } from "../model/schema/workflow";
import { coldRedirectTarget, isWorkflowMissing, listWithout } from "./action-rules";
import { useWorkflowActions } from "./actions";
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
  readonly refresh: () => Promise<void>;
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
  const toast = useToast();
  const list = useFetch(() => api.listWorkflows(), "workflows");
  const runList = useRunList();
  const waiting = useWaiting();
  const { refetch: refetchList } = list;
  const { refetch: refetchRuns } = runList;
  const refresh = useCallback(async () => {
    const reloaded = refetchList();
    refetchRuns();
    await reloaded;
  }, [refetchList, refetchRuns]);
  const workflowId = route.kind === "workflow" ? route.id : null;
  const runId = route.kind === "workflow" || route.kind === "home" ? route.runId : null;
  const actions = useWorkflowActions({
    workflowId,
    summaries: list.data ?? NO_ITEMS,
    refresh,
    toast,
  });
  const { gone } = actions;
  const items = useMemo(
    () => (list.data === null ? null : listWithout(list.data, gone)),
    [list.data, gone],
  );
  const cold = useRef(current.kind === "home");
  useEffect(() => {
    if (current.kind !== "home") cold.current = false;
    const recent = coldRedirectTarget(cold.current, route.kind, items);
    if (recent === null) return;
    cold.current = false;
    navigate(
      { kind: "workflow", id: recent, version: null, runId: null, node: null },
      { replace: true, force: true },
    );
  }, [current.kind, route.kind, items]);
  useEffect(() => {
    if (runId !== null) refetchRuns();
  }, [runId, refetchRuns]);
  const summary = items?.find((item) => item.id === workflowId) ?? null;
  const missing = isWorkflowMissing({
    workflowId,
    runId,
    items,
    loading: list.status === "loading",
  });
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
