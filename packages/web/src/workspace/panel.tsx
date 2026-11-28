import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FetchState } from "../api/client";
import { ApiError, listRuns, listVersions, useFetch } from "../api/client";
import type { RunStatus, RunSummary, VersionSummary, WorkflowSummary } from "../api/schema";
import { navigate } from "../route";
import { asRunStatus } from "../run/run-state";
import { waitingLabel } from "../run/use-run";
import { MAX_NAME } from "../state/graph";
import { defaultStorage, isMuted, type KeyValueStore, setMuted } from "../state/storage";
import { Callout, EmptyState, Icon, IconTip, RunStatusBadge } from "../ui/primitives";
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
  const { busy, onNew, list, runList, waitingCount, collapsed, onCollapsedChange } = props;
  const flow = useDeleteFlow(props.onRemove);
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
}

export function PanelTabs(props: PanelTabsProps) {
  const { busy, onNew, list, runList, waitingCount } = props;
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
            <span
              className="badge wp-count"
              data-status="waiting"
              role="status"
              aria-label={waitingLabel(waitingCount)}
              title={waitingLabel(waitingCount)}
            >
              {waitingCount}
            </span>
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
        <span
          className="wp-rail-dot"
          data-status="waiting"
          role="status"
          aria-label={waitingLabel(waitingCount)}
          title={waitingLabel(waitingCount)}
        >
          {waitingCount}
        </span>
      ) : null}
    </div>
  );
}

export interface WorkflowTreeProps extends GroupActions {
  readonly list: FetchState<readonly WorkflowSummary[]>;
  readonly activeId: string | null;
  readonly openedVersion: number | null;
  readonly onRetry: () => void;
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

const formatDate = (iso: string): string => iso.slice(0, 16).replace("T", " ");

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
        <RenameInput
          name={item.name}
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
      <a
        className="nav-link wp-link wp-group-link"
        data-open={current ? "" : undefined}
        href={hrefOf(item.id, null)}
        aria-current={current ? "true" : undefined}
        title={item.name}
        onClick={openOnClick(item.id, null)}
      >
        <span className="wp-name">{item.name}</span>
      </a>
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
}

function VersionRow({ item, entry, current, busy, onDuplicate }: VersionRowProps) {
  return (
    <li className="wp-item" data-row="version">
      <a
        className="nav-link wp-link"
        data-open={current ? "" : undefined}
        href={hrefOf(item.id, entry.version)}
        aria-current={current ? "true" : undefined}
        title={`${item.name} v${entry.version}, saved ${formatDate(entry.created_at)}`}
        onClick={openOnClick(item.id, entry.version)}
      >
        <span className="wp-name">v{entry.version}</span>
        <span className="wp-version">{formatDate(entry.created_at)}</span>
      </a>
      <RowMenu
        label={`${item.name} v${entry.version}`}
        items={[{ value: "duplicate", label: "Duplicate from this version", disabled: busy }]}
        onAction={() => onDuplicate({ id: item.id, name: item.name, version: entry.version })}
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

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

function formatTime(ms: number | null): string {
  if (ms === null) return "";
  const date = new Date(ms);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay(date, new Date())) return time;
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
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
        <span className="wp-run-time muted">{formatTime(row.startedAt)}</span>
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

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function useRunList() {
  const first = useFetch((signal) => listRuns({ limit: RUN_PAGE }, signal), "all-runs");
  const [more, setMore] = useState<readonly RunSummary[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const firstData = first.data;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new first page restarts the paging
  useEffect(() => {
    setMore([]);
    setExhausted(false);
    setMoreError(null);
  }, [firstData]);

  const runs = useMemo(
    () => (firstData === null ? null : mergeRuns(firstData, more)),
    [firstData, more],
  );
  const loaded = runs?.length ?? 0;
  const hasMore = firstData !== null && !exhausted && firstData.length >= RUN_PAGE;

  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setMoreError(null);
    listRuns({ limit: RUN_PAGE, offset: loaded }).then(
      (page) => {
        setMore((current) => mergeRuns(current, page));
        if (page.length < RUN_PAGE) setExhausted(true);
        setLoadingMore(false);
      },
      (caught: unknown) => {
        setMoreError(messageOf(caught));
        setLoadingMore(false);
      },
    );
  }, [loaded]);

  return {
    runs,
    loading: first.status === "loading" || first.status === "idle",
    error: first.error,
    refetch: first.refetch,
    hasMore,
    loadingMore,
    moreError,
    loadMore,
  };
}

export const RUN_PAGE = 50;

export const sortVersions = (versions: readonly VersionSummary[]): readonly VersionSummary[] =>
  [...versions].sort((a, b) => b.version - a.version);

const startedAt = (run: RunSummary): number => run.created_at ?? Number.NEGATIVE_INFINITY;

export function sortRuns(runs: readonly RunSummary[]): readonly RunSummary[] {
  const rank = (run: RunSummary) => (run.status === "waiting" ? 0 : 1);
  return [...runs].sort((a, b) => rank(a) - rank(b) || startedAt(b) - startedAt(a));
}

export function mergeRuns(
  first: readonly RunSummary[],
  more: readonly RunSummary[],
): readonly RunSummary[] {
  const seen = new Set(first.map((run) => run.run_id));
  return [...first, ...more.filter((run) => !seen.has(run.run_id))];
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
    name:
      (run.workflow_id === null ? null : names.get(run.workflow_id)) ??
      run.workflow_id ??
      "Unknown workflow",
    version: run.version,
    startedAt: run.created_at,
    status: asRunStatus(run.status) ?? "pending",
  }));
}

export const PANEL_KEY = "sosho.panel.collapsed.v2";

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
  if (error instanceof ApiError && error.status === 409) return ACTIVE_RUN_TEXT;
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

interface RenameInputProps {
  readonly name: string;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly onClose: () => void;
}

export function RenameInput({ name, onRename, onClose }: RenameInputProps) {
  const [draft, setDraft] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function commit() {
    const next = draft.trim();
    if (pending) return;
    if (next === "" || next === name) {
      onClose();
      return;
    }
    setPending(true);
    setError(null);
    const failure = await onRename(next);
    if (failure === null) {
      onClose();
      return;
    }
    setPending(false);
    setError(failure);
  }

  return (
    <div className="wp-rename">
      <Input
        className="wp-rename-input"
        aria-label={`Rename ${name}`}
        value={draft}
        maxLength={MAX_NAME}
        disabled={pending}
        autoFocus
        aria-invalid={error !== null}
        onValueChange={(value) => setDraft(value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <Button
        data-variant="primary"
        aria-label="Save name"
        disabled={pending}
        onClick={() => void commit()}
      >
        {pending ? <span className="spinner" aria-hidden="true" /> : <Icon name="tick" />}
      </Button>
      {error === null ? null : (
        <p className="wp-rename-error" role="alert">
          {error}
        </p>
      )}
    </div>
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
