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
import { useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { WorkflowSummary } from "../api/schema";
import { type FetchState, useFetch } from "../api/use-fetch";
import { formatTimestamp } from "../format-time";
import { navigate } from "../route";
import { Callout } from "../ui/callout";
import { EmptyState, Hint, Icon, IconTip, RunStatusBadge } from "../ui/primitives";
import type { DuplicateSource } from "./actions";
import { exportText } from "./import-file";
import { InlineRename } from "./inline-rename";
import {
  type RunListModel,
  type RunRow,
  runRows,
  sortVersions,
  type VersionEntry,
} from "./run-list";
import { isMuted, setMuted } from "./storage";
import { waitingLabel } from "./waiting";

interface WorkflowPanelProps extends Omit<PanelTabsProps, "onDelete" | "waitingCount"> {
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
  const { busy, onNew, onImport, list, runList, collapsed, onCollapsedChange } = props;
  const waitingCount = props.waiting.size;
  const flow = useDeleteFlow(props.onRemove);
  async function exportVersion(id: string, version: number) {
    try {
      const record = await api.version(id, version);
      const blob = new Blob([exportText(record.workflow)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${id}-v${version}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
          waiting={props.waiting}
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

interface PanelTabsProps extends WorkflowTreeProps {
  readonly waiting: ReadonlySet<string>;
  readonly waitingCount: number;
  readonly runList: RunListModel;
  readonly activeRunId: string | null;
  readonly onNew: () => void;
  readonly onImport?: (file: File) => void;
}

function PanelTabs(props: PanelTabsProps) {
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
          <RunsTab
            model={runList}
            waiting={props.waiting}
            names={names}
            activeRunId={props.activeRunId}
          />
        </div>
      </TabsPanel>
    </Tabs>
  );
}

function PanelRail({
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

interface WorkflowTreeProps extends GroupActions {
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

function WorkflowTree(props: WorkflowTreeProps) {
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
          {...(props.onExportVersion ? { onExportVersion: props.onExportVersion } : {})}
        />
      ))}
    </ul>
  );
}

interface GroupActions {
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
    navigate({ kind: "workflow", id, version, runId: null, node: null });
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
  readonly entry: VersionEntry;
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

function Versions(props: WorkflowGroupProps & { readonly rows: readonly VersionEntry[] }) {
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

function WorkflowGroup(props: WorkflowGroupProps) {
  const { item } = props;
  const versions = useFetch(
    () => api.versions(item.id),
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

interface RunsTabProps {
  readonly model: RunListModel;
  readonly waiting: ReadonlySet<string>;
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
          navigate({
            kind: "workflow",
            id: workflowId,
            version: row.version,
            runId: row.runId,
            node: null,
          });
        }}
      >
        {body}
      </a>
    </li>
  );
}

function RunsTab({ model, waiting, names, activeRunId }: RunsTabProps) {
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
        {runRows(runs, names, waiting).map((row) => (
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

interface RowMenuItem {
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

function RowMenu({ label, items, onAction }: RowMenuProps) {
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

function DeleteDialog({ name, error, pending, onCancel, onConfirm }: DeleteDialogProps) {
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

function useDeleteFlow(onRemove: (id: string, name: string) => Promise<string | null>) {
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
