import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { FetchState } from "../api/client";
import { ApiError, getVersion, listRuns, listVersions, useFetch } from "../api/client";
import type { RunStatus, RunSummary, VersionSummary, WorkflowSummary } from "../api/schema";
import { workflowDisplayName } from "../display";
import { formatTimestamp } from "../format-time";
import { navigate } from "../route";
import { waitingLabel } from "../run/use-run";
import { defaultStorage, isMuted, type KeyValueStore, PANEL_KEY, setMuted } from "../state/storage";
import { Callout, EmptyState, Hint, Icon, IconTip, RunStatusBadge } from "../ui/primitives";
import { InlineRename } from "./inline-rename";
import type { DuplicateSource } from "./session";

interface WorkflowPanelProps extends Omit<PanelTabsProps, "onDelete"> {
  readonly collapsed: boolean;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  readonly onRemove: (id: string, name: string) => Promise<string | null>;
}

function SoundToggle() {
  const [muted, setMutedState] = useState(isMuted);
  const label = muted ? "Sound off" : "Sound on";
  return (
    <div className="wp-footer">
      <Button
        data-variant="ghost"
        aria-pressed={muted}
        onClick={() => {
          setMuted(!muted);
          setMutedState(!muted);
        }}
      >
        <Icon name={muted ? "mute" : "volume"} />
        {label}
      </Button>
    </div>
  );
}

export function WorkflowPanel(props: WorkflowPanelProps) {
  const { busy, onNew, onImport, list, runList, waitingCount, collapsed, onCollapsedChange } =
    props;
  const flow = useDeleteFlow(props.onRemove);
  async function exportVersion(id: string, version: number) {
    try {
      const workflow = await getVersion(id, version);
      const blob = new Blob([JSON.stringify(workflow, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${workflow.name}-v${version}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      return;
    }
  }
  return (
    <aside
      className="workspace-panel"
      aria-label="Workflows and runs"
      data-collapsed={collapsed ? "" : undefined}
    >
      <PanelRail waitingCount={waitingCount} onExpand={() => onCollapsedChange(false)} />
      <div className="wp-full" inert={collapsed}>
        <div className="wp-top">
          <a className="brand" href="/">
            <span className="brand-mark" aria-hidden="true" />
            Sosho
          </a>
          <IconTip
            icon="chevronLeft"
            label="Collapse panel"
            side="right"
            onClick={() => onCollapsedChange(true)}
          />
        </div>
        <PanelTabs
          list={list}
          activeId={props.activeId}
          openedVersion={props.openedVersion}
          busy={busy}
          onRetry={props.onRetry}
          onDuplicate={props.onDuplicate}
          onRename={props.onRename}
          onDelete={flow.ask}
          onNew={onNew}
          {...(onImport ? { onImport } : {})}
          onExportVersion={exportVersion}
          waitingCount={waitingCount}
          runList={runList}
          activeRunId={props.activeRunId}
        />
        <SoundToggle />
      </div>
      <DeleteDialog
        name={flow.target?.name ?? null}
        error={flow.error}
        pending={flow.pending}
        onCancel={flow.cancel}
        onConfirm={() => void flow.confirm()}
      />
    </aside>
  );
}

export interface PanelTabsProps extends WorkflowTreeProps {
  readonly waitingCount: number;
  readonly runList: RunListModel;
  readonly activeRunId: string | null;
  readonly onNew: () => void;
  readonly onImport?: (file: File) => void;
}

export function PanelTabs(props: PanelTabsProps) {
  const { busy, onNew, onImport, list, runList, waitingCount } = props;
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<string | null>("workflows");
  const names = useMemo(
    () => new Map((list.data ?? []).map((item) => [item.id, item.name])),
    [list.data],
  );
  const { refetch } = runList;
  return (
    <Tabs
      className="wp-tabs"
      value={tab}
      onValueChange={(value) => {
        setTab(value);
        if (value === "runs") refetch();
      }}
    >
      <TabsList aria-label="Left panel">
        <TabsTab value="workflows">Workflows</TabsTab>
        <TabsTab value="runs">
          Runs
          {waitingCount > 0 ? (
            <Hint
              label={waitingLabel(waitingCount)}
              render={
                <span
                  className="badge wp-count"
                  data-status="waiting"
                  role="status"
                  aria-label={waitingLabel(waitingCount)}
                />
              }
            >
              {waitingCount}
            </Hint>
          ) : null}
        </TabsTab>
        <TabsIndicator />
      </TabsList>
      <TabsPanel value="workflows" className="wp-pane">
        <div className="wp-head">
          <Button data-variant="primary" onClick={onNew} disabled={busy}>
            <Icon name="plus" />
            New
          </Button>
          <Button
            data-variant="secondary"
            onClick={() => fileInput.current?.click()}
            disabled={busy || onImport === undefined}
          >
            <Icon name="paste" />
            Import
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined && onImport !== undefined) void onImport(file);
              event.target.value = "";
            }}
          />
        </div>
        <div className="wp-list">
          <WorkflowTree {...props} />
        </div>
      </TabsPanel>
      <TabsPanel value="runs" className="wp-pane">
        <div className="wp-list">
          <RunsTab model={runList} names={names} activeRunId={props.activeRunId} />
        </div>
      </TabsPanel>
    </Tabs>
  );
}

export function PanelRail({
  waitingCount,
  onExpand,
}: {
  readonly waitingCount: number;
  readonly onExpand: () => void;
}) {
  return (
    <div className="wp-rail">
      <IconTip icon="chevronRight" label="Expand panel" side="right" onClick={onExpand} />
      {waitingCount > 0 ? (
        <Hint
          label={waitingLabel(waitingCount)}
          side="right"
          render={
            <span
              className="wp-rail-dot"
              data-status="waiting"
              role="status"
              aria-label={waitingLabel(waitingCount)}
            />
          }
        >
          {waitingCount}
        </Hint>
      ) : null}
    </div>
  );
}

export interface WorkflowTreeProps extends GroupActions {
  readonly list: FetchState<readonly WorkflowSummary[]>;
  readonly activeId: string | null;
  readonly openedVersion: number | null;
  readonly onRetry: () => void;
  readonly onExportVersion?: (id: string, version: number) => void;
}

function Skeletons() {
  return (
    <ul className="nav-list" aria-label="Loading workflows">
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="wp-row">
          <span className="skeleton" data-width="2" />
        </li>
      ))}
    </ul>
  );
}

export function WorkflowTree(props: WorkflowTreeProps) {
  const { list, activeId, openedVersion, onRetry } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  if (list.status === "error" && list.data === null) {
    return (
      <div className="stack-tight">
        <Callout tone="danger" title="Could not load workflows">
          {list.error.message}
        </Callout>
        <Button data-variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }
  if (list.data === null) return <Skeletons />;
  if (list.data.length === 0) {
    return (
      <EmptyState icon="workflow" title="No workflows">
        Use New to create the first workflow.
      </EmptyState>
    );
  }
  return (
    <ul className="wp-groups" aria-label="Workflows">
      {list.data.map((item) => (
        <WorkflowGroup
          key={item.id}
          item={item}
          activeId={activeId}
          openedVersion={openedVersion}
          renaming={renaming === item.id}
          onRenameStart={setRenaming}
          busy={props.busy}
          onDuplicate={props.onDuplicate}
          onRename={props.onRename}
          onDelete={props.onDelete}
        />
      ))}
    </ul>
  );
}

export interface GroupActions {
  readonly busy: boolean;
  readonly onDuplicate: (source: DuplicateSource) => void;
  readonly onRename: (id: string, name: string) => Promise<string | null>;
  readonly onDelete: (id: string, name: string) => void;
  readonly onExportVersion?: (id: string, version: number) => void;
}

interface WorkflowGroupProps extends GroupActions {
  readonly item: WorkflowSummary;
  readonly activeId: string | null;
  readonly openedVersion: number | null;
  readonly renaming: boolean;
  readonly onRenameStart: (id: string | null) => void;
}

const plainClick = (event: React.MouseEvent): boolean =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0);

function hrefOf(id: string, version: number | null): string {
  return `/w/${encodeURIComponent(id)}${version === null ? "" : `?v=${version}`}`;
}

function openOnClick(id: string, version: number | null) {
  return (event: React.MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    navigate({ kind: "workflow", id, version, runId: null });
  };
}

function Header(props: WorkflowGroupProps & { readonly empty: boolean }) {
  const { item, activeId, openedVersion, busy, empty, renaming } = props;
  const active = item.id === activeId;
  if (renaming) {
    return (
      <div className="wp-group-head" data-renaming="">
        <InlineRename
          name={item.name}
          label={`Rename ${item.name}`}
          variant="panel"
          onRename={(name) => props.onRename(item.id, name)}
          onClose={() => props.onRenameStart(null)}
        />
      </div>
    );
  }
  const latest = item.latest_version;
  const current = empty && active && openedVersion === null;
  return (
    <div className="wp-group-head" data-active={active ? "" : undefined}>
      <Hint
        label={item.name}
        side="right"
        render={
          <a
            className="nav-link wp-link wp-group-link"
            data-open={current ? "" : undefined}
            href={hrefOf(item.id, null)}
            aria-current={current ? "true" : undefined}
            onClick={openOnClick(item.id, null)}
          />
        }
      >
        <span className="wp-name">{item.name}</span>
      </Hint>
      <RowMenu
        label={item.name}
        items={[
          { value: "rename", label: "Rename" },
          { value: "duplicate", label: "Duplicate", disabled: busy || latest === null },
          { value: "delete", label: "Delete", destructive: true },
        ]}
        onAction={(value) => {
          if (value === "rename") props.onRenameStart(item.id);
          if (value === "duplicate" && latest !== null) {
            props.onDuplicate({ id: item.id, name: item.name, version: latest });
          }
          if (value === "delete") props.onDelete(item.id, item.name);
        }}
      />
    </div>
  );
}

interface VersionRowProps {
  readonly item: WorkflowSummary;
  readonly entry: VersionSummary;
  readonly current: boolean;
  readonly busy: boolean;
  readonly onDuplicate: (source: DuplicateSource) => void;
  readonly onExport: (id: string, version: number) => void;
}

function VersionRow({ item, entry, current, busy, onDuplicate, onExport }: VersionRowProps) {
  return (
    <li className="wp-item" data-row="version">
      <Hint
        label={`${item.name} v${entry.version}, saved ${formatTimestamp(entry.created_at)}`}
        side="right"
        render={
          <a
            className="nav-link wp-link"
            data-open={current ? "" : undefined}
            href={hrefOf(item.id, entry.version)}
            aria-current={current ? "true" : undefined}
            onClick={openOnClick(item.id, entry.version)}
          />
        }
      >
        <span className="wp-name">v{entry.version}</span>
        <span className="wp-version">{formatTimestamp(entry.created_at)}</span>
      </Hint>
      <RowMenu
        label={`${item.name} v${entry.version}`}
        items={[
          { value: "duplicate", label: "Duplicate from this version", disabled: busy },
          { value: "export", label: "Export as JSON" },
        ]}
        onAction={(value) => {
          if (value === "duplicate")
            onDuplicate({ id: item.id, name: item.name, version: entry.version });
          if (value === "export") onExport(item.id, entry.version);
        }}
      />
    </li>
  );
}

function Versions(props: WorkflowGroupProps & { readonly rows: readonly VersionSummary[] }) {
  const { item, activeId, openedVersion, busy, onDuplicate, rows } = props;
  return (
    <ul className="wp-versions" aria-label={`${item.name} versions`}>
      {rows.map((entry) => (
        <VersionRow
          key={entry.version}
          item={item}
          entry={entry}
          current={item.id === activeId && entry.version === openedVersion}
          busy={busy}
          onDuplicate={onDuplicate}
          onExport={(id, version) => props.onExportVersion?.(id, version)}
        />
      ))}
    </ul>
  );
}

export function WorkflowGroup(props: WorkflowGroupProps) {
  const { item } = props;
  const versions = useFetch(
    (signal) => listVersions(item.id, signal),
    `versions:${item.id}:${item.latest_version}`,
  );
  const rows = versions.data === null ? null : sortVersions(versions.data);
  return (
    <li className="wp-group" data-group={item.id}>
      <Header {...props} empty={rows !== null && rows.length === 0} />
      {rows === null ? (
        versions.error === null ? (
          <span className="skeleton wp-versions-skeleton" data-width="2" />
        ) : (
          <p className="muted wp-note" role="alert">
            Could not load versions of {item.name}.
          </p>
        )
      ) : (
        <Versions {...props} rows={rows} />
      )}
    </li>
  );
}

export type RunListModel = ReturnType<typeof useRunList>;

interface RunsTabProps {
  readonly model: RunListModel;
  readonly names: ReadonlyMap<string, string>;
  readonly activeRunId: string | null;
}

function Row({ row, current }: { readonly row: RunRow; readonly current: boolean }) {
  const { workflowId } = row;
  const body = (
    <>
      <span className="wp-run-main">
        <span className="wp-name">{row.name}</span>
        <span className="wp-version">{row.version === null ? "none" : `v${row.version}`}</span>
      </span>
      <span className="wp-run-sub">
        <RunStatusBadge status={row.status} />
        <span className="wp-run-time muted">{formatTimestamp(row.startedAt)}</span>
      </span>
    </>
  );
  if (workflowId === null) return <li className="wp-run">{body}</li>;
  return (
    <li>
      <a
        className="nav-link wp-run"
        data-open={current ? "" : undefined}
        aria-current={current ? "true" : undefined}
        href={`/w/${encodeURIComponent(workflowId)}?run=${encodeURIComponent(row.runId)}`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          navigate({ kind: "workflow", id: workflowId, version: row.version, runId: row.runId });
        }}
      >
        {body}
      </a>
    </li>
  );
}

export function RunsTab({ model, names, activeRunId }: RunsTabProps) {
  const { runs, error, loading } = model;
  if (runs === null && error !== null) {
    return (
      <div className="stack-tight">
        <Callout tone="danger" title="Could not load runs">
          {error.message}
        </Callout>
        <Button data-variant="secondary" onClick={model.refetch}>
          Retry
        </Button>
      </div>
    );
  }
  if (runs === null || (loading && runs.length === 0)) {
    return (
      <ul className="nav-list" aria-label="Loading runs">
        {[0, 1, 2, 3].map((row) => (
          <li key={row} className="wp-row">
            <span className="skeleton" data-width="2" />
          </li>
        ))}
      </ul>
    );
  }
  if (runs.length === 0) {
    return (
      <EmptyState icon="run" title="No runs">
        Runs appear here after you start one.
      </EmptyState>
    );
  }
  return (
    <>
      <ul className="nav-list" aria-label="Runs">
        {runRows(runs, names).map((row) => (
          <Row key={row.runId} row={row} current={row.runId === activeRunId} />
        ))}
      </ul>
      {model.moreError === null ? null : (
        <Callout tone="danger" title="Could not load more runs">
          {model.moreError}
        </Callout>
      )}
      {model.hasMore ? (
        <Button data-variant="secondary" disabled={model.loadingMore} onClick={model.loadMore}>
          {model.loadingMore ? <span className="spinner" aria-hidden="true" /> : null}
          Load more
        </Button>
      ) : null}
    </>
  );
}

export const RUN_PAGE = 50;
export const MAX_RUN_WINDOW = 200;

export interface RunWindow {
  readonly limit: number;
  readonly settledLimit: number;
  readonly generation: number;
  readonly items: readonly RunSummary[] | null;
  readonly pending: "initial" | "grow" | "refetch" | null;
  readonly error: string | null;
}

export type RunWindowAction =
  | { readonly type: "grow" }
  | { readonly type: "refetch" }
  | {
      readonly type: "loaded";
      readonly generation: number;
      readonly items: readonly RunSummary[];
    }
  | { readonly type: "failed"; readonly generation: number; readonly message: string };

export const initialRunWindow = (): RunWindow => ({
  limit: RUN_PAGE,
  settledLimit: RUN_PAGE,
  generation: 0,
  items: null,
  pending: "initial",
  error: null,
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
      };
    case "refetch":
      return { ...state, generation: state.generation + 1, pending: "refetch", error: null };
    case "loaded":
      if (action.generation !== state.generation) return state;
      return {
        ...state,
        items: action.items,
        settledLimit: state.limit,
        pending: null,
        error: null,
      };
    case "failed":
      if (action.generation !== state.generation) return state;
      return { ...state, limit: state.settledLimit, pending: null, error: action.message };
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function useRunList() {
  const [view, dispatch] = useReducer(runWindowReducer, undefined, initialRunWindow);
  const { generation, limit } = view;
  const latest = useRef(limit);
  latest.current = limit;

  useEffect(() => {
    const controller = new AbortController();
    listRuns({ limit: latest.current }, controller.signal).then(
      (items) => dispatch({ type: "loaded", generation, items }),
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
  const { items, pending, error } = view;
  return {
    runs: items,
    loading: pending === "initial" || (pending === "refetch" && items === null),
    error: items === null && error !== null ? new Error(error) : null,
    refetch,
    hasMore: hasMoreRuns(view),
    loadingMore: pending === "grow",
    moreError: items === null ? null : error,
    loadMore,
  };
}

export const sortVersions = (versions: readonly VersionSummary[]): readonly VersionSummary[] =>
  [...versions].sort((a, b) => b.version - a.version);

const startedAt = (run: RunSummary): number => run.created_at ?? Number.NEGATIVE_INFINITY;

export function sortRuns(runs: readonly RunSummary[]): readonly RunSummary[] {
  const rank = (run: RunSummary) => (run.status === "waiting" ? 0 : 1);
  return [...runs].sort((a, b) => rank(a) - rank(b) || startedAt(b) - startedAt(a));
}

export interface RunRow {
  readonly runId: string;
  readonly workflowId: string | null;
  readonly name: string;
  readonly version: number | null;
  readonly startedAt: number | null;
  readonly status: RunStatus;
}

export function runRows(
  runs: readonly RunSummary[],
  names: ReadonlyMap<string, string>,
): readonly RunRow[] {
  return sortRuns(runs).map((run) => ({
    runId: run.run_id,
    workflowId: run.workflow_id,
    name: workflowDisplayName(run.workflow_id === null ? null : names.get(run.workflow_id)),
    version: run.version,
    startedAt: run.created_at,
    status: run.status,
  }));
}

export function readCollapsed(storage: KeyValueStore | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(PANEL_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCollapsed(
  collapsed: boolean,
  storage: KeyValueStore | null = defaultStorage(),
): void {
  try {
    storage?.setItem(PANEL_KEY, collapsed ? "1" : "0");
  } catch {
    return;
  }
}

export function usePanelCollapsed(): readonly [boolean, (collapsed: boolean) => void] {
  const [collapsed, setState] = useState(() => readCollapsed());
  const set = useCallback((next: boolean) => {
    setState(next);
    writeCollapsed(next);
  }, []);
  return [collapsed, set];
}

export function nextAfterDelete(
  items: readonly { readonly id: string }[],
  deletedId: string,
): string | null {
  const at = items.findIndex((item) => item.id === deletedId);
  if (at < 0) return null;
  return (items[at + 1] ?? items[at - 1])?.id ?? null;
}

export const ACTIVE_RUN_TEXT =
  "This workflow has an active run. Cancel the run, then delete the workflow.";

export function deleteFailure(error: unknown): string {
  if (error instanceof ApiError && error.kind === "conflict") return ACTIVE_RUN_TEXT;
  return error instanceof Error ? error.message : String(error);
}

export interface RowMenuItem {
  readonly value: string;
  readonly label: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}

interface RowMenuProps {
  readonly label: string;
  readonly items: readonly RowMenuItem[];
  readonly onAction: (value: string) => void;
}

export function RowMenu({ label, items, onAction }: RowMenuProps) {
  return (
    <Menu onAction={(value) => onAction(value)}>
      <MenuTrigger
        render={
          <Button data-variant="ghost" className="wp-more" aria-label={`Actions for ${label}`} />
        }
      >
        <Icon name="more" />
      </MenuTrigger>
      <MenuContent>
        {items.map((item) => (
          <MenuItem
            key={item.value}
            value={item.value}
            disabled={item.disabled ?? false}
            destructive={item.destructive ?? false}
          >
            {item.label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

interface DeleteDialogProps {
  readonly name: string | null;
  readonly error: string | null;
  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function DeleteDialog({ name, error, pending, onCancel, onConfirm }: DeleteDialogProps) {
  return (
    <AlertDialog
      open={name !== null}
      onOpenChange={(open, details) => {
        if (open) return;
        if (pending) details.cancel();
        else if (details.returnValue === "confirm") {
          details.cancel();
          onConfirm();
        } else onCancel();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <div data-slot="stack">
          <AlertDialogTitle>Delete {name ?? "workflow"}?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes {name ?? "the workflow"}, all of its versions, and all of its runs. You
            cannot undo it.
          </AlertDialogDescription>
          {error === null ? null : (
            <p className="wp-delete-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div data-slot="row" className="wp-dialog-actions">
          <AlertDialogClose disabled={pending}>Cancel</AlertDialogClose>
          <AlertDialogClose data-variant="danger" value="confirm" disabled={pending}>
            {pending ? "Deleting" : "Delete"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

interface PendingDelete {
  readonly id: string;
  readonly name: string;
}

type DeleteState =
  | { readonly kind: "closed" }
  | { readonly kind: "asking"; readonly target: PendingDelete; readonly error: string | null }
  | { readonly kind: "deleting"; readonly target: PendingDelete };

export function useDeleteFlow(onRemove: (id: string, name: string) => Promise<string | null>) {
  const [state, setState] = useState<DeleteState>({ kind: "closed" });
  const target = state.kind === "closed" ? null : state.target;
  const ask = (id: string, name: string) =>
    setState({ kind: "asking", target: { id, name }, error: null });
  const cancel = () => setState({ kind: "closed" });
  const confirm = async () => {
    if (state.kind !== "asking") return;
    const { target: current } = state;
    setState({ kind: "deleting", target: current });
    const failure = await onRemove(current.id, current.name);
    setState(
      failure === null ? { kind: "closed" } : { kind: "asking", target: current, error: failure },
    );
  };
  const error = state.kind === "asking" ? state.error : null;
  return { target, error, pending: state.kind === "deleting", ask, cancel, confirm };
}
