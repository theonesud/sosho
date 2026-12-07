import { useCallback, useEffect, useReducer, useRef } from "react";
import { messageOf } from "../../../shell/lib/message-of";
import { api, type VersionSummary } from "../api/client";
import type { RunRecord } from "../model/schema/run";
import type { PanelStatus } from "../parts/status-badge";

export type VersionEntry = VersionSummary;

export const RUN_PAGE = 50;
export const MAX_RUN_WINDOW = 200;

interface RunWindow {
  readonly limit: number;
  readonly settledLimit: number;
  readonly generation: number;
  readonly items: readonly RunRecord[] | null;
  readonly pending: "initial" | "grow" | "refetch" | null;
  readonly error: string | null;
  readonly errorFrom: "grow" | "refresh" | null;
}

type RunWindowAction =
  | { readonly type: "grow" }
  | { readonly type: "refetch" }
  | {
      readonly type: "loaded";
      readonly generation: number;
      readonly items: readonly RunRecord[];
    }
  | { readonly type: "failed"; readonly generation: number; readonly message: string };

export const initialRunWindow = (): RunWindow => ({
  limit: RUN_PAGE,
  settledLimit: RUN_PAGE,
  generation: 0,
  items: null,
  pending: "initial",
  error: null,
  errorFrom: null,
});

export const hasMoreRuns = (window: RunWindow): boolean =>
  window.items !== null &&
  window.settledLimit < MAX_RUN_WINDOW &&
  window.items.length === window.settledLimit;

export function runWindowReducer(state: RunWindow, action: RunWindowAction): RunWindow {
  switch (action.type) {
    case "grow":
      return {
        ...state,
        limit: Math.min(state.limit + RUN_PAGE, MAX_RUN_WINDOW),
        generation: state.generation + 1,
        pending: "grow",
        error: null,
        errorFrom: null,
      };
    case "refetch":
      return {
        ...state,
        generation: state.generation + 1,
        pending: "refetch",
        error: null,
        errorFrom: null,
      };
    case "loaded":
      if (action.generation !== state.generation) return state;
      return {
        ...state,
        items: action.items,
        settledLimit: state.limit,
        pending: null,
        error: null,
        errorFrom: null,
      };
    case "failed":
      if (action.generation !== state.generation) return state;
      return {
        ...state,
        limit: state.settledLimit,
        pending: null,
        error: action.message,
        errorFrom: state.pending === "grow" ? "grow" : "refresh",
      };
  }
}

export function useRunList() {
  const [view, dispatch] = useReducer(runWindowReducer, undefined, initialRunWindow);
  const { generation, limit } = view;
  const latest = useRef(limit);
  latest.current = limit;

  useEffect(() => {
    const controller = new AbortController();
    api.listAllRuns(latest.current).then(
      (items) => {
        if (!controller.signal.aborted) dispatch({ type: "loaded", generation, items });
      },
      (caught: unknown) => {
        if (!controller.signal.aborted) {
          dispatch({ type: "failed", generation, message: messageOf(caught) });
        }
      },
    );
    return () => controller.abort();
  }, [generation]);

  const refetch = useCallback(() => dispatch({ type: "refetch" }), []);
  const loadMore = useCallback(() => dispatch({ type: "grow" }), []);
  const { items, pending, error, errorFrom } = view;
  return {
    runs: items,
    loading: pending === "initial" || (pending === "refetch" && items === null),
    error: items === null && error !== null ? new Error(error) : null,
    refetch,
    hasMore: hasMoreRuns(view),
    loadingMore: pending === "grow",
    moreError: items !== null && errorFrom === "grow" ? error : null,
    refreshError: items !== null && errorFrom === "refresh" ? error : null,
    loadMore,
  };
}

export type RunListModel = ReturnType<typeof useRunList>;

export const sortVersions = (versions: readonly VersionEntry[]): readonly VersionEntry[] =>
  [...versions].sort((a, b) => b.version - a.version);

export interface RunRow {
  readonly runId: string;
  readonly workflowId: string;
  readonly name: string;
  readonly version: number;
  readonly startedAt: string;
  readonly status: PanelStatus;
}

const FINISHED: Readonly<Record<RunRecord["status"], PanelStatus>> = {
  running: "running",
  done: "succeeded",
  failed: "failed",
  stopped: "cancelled",
  cancelled: "cancelled",
};

export function statusOf(run: RunRecord, waiting: ReadonlySet<string>): PanelStatus {
  return run.status === "running" && waiting.has(run.id) ? "waiting" : FINISHED[run.status];
}

export function runRows(
  runs: readonly RunRecord[],
  names: ReadonlyMap<string, string>,
  waiting: ReadonlySet<string>,
): readonly RunRow[] {
  const rows = runs.map((run) => ({
    runId: run.id,
    workflowId: run.workflow_id,
    name: names.get(run.workflow_id)?.trim() || "Deleted workflow",
    version: run.version,
    startedAt: run.started_at,
    status: statusOf(run, waiting),
  }));
  const rank = (row: RunRow) => (row.status === "waiting" ? 0 : 1);
  return rows.sort(
    (a, b) => rank(a) - rank(b) || Date.parse(b.startedAt) - Date.parse(a.startedAt),
  );
}
