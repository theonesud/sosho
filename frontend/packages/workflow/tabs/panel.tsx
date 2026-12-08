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
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";
import { useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "../../../shell/frame/router";
import { InlineRename } from "../../../shell/hud/inline-rename";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { messageOf } from "../../../shell/lib/message-of";
import { type ToastApi, useToast } from "../../../shell/lib/toast";
import { type FetchState, useFetch } from "../../../shell/lib/use-fetch";
import { Callout } from "../../../shell/ui/callout";
import { EmptyState, Hint, Icon } from "../../../shell/ui/primitives";
import { api } from "../api/client";
import type { WorkflowSummary } from "../model/schema/workflow";
import { RunStatusBadge } from "../parts/status-badge";
import type { DuplicateSource } from "./actions";
import {
  askDelete,
  CLOSED,
  cancelDelete,
  type DeleteState,
  type DeleteView,
  deleteView,
  finishDelete,
  startDelete,
} from "./delete-state";
import { exportText } from "./import-file";
import { isMuted, setMuted } from "./mute";
import {
  type RunListModel,
  type RunRow,
  runRows,
  sortVersions,
  type VersionEntry,
} from "./run-list";
import { waitingLabel } from "./waiting";
import { useWorkspace } from "./workspace-context";

export function SoundToggle() {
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

export function WaitingBadge() {
  const { waiting } = useWorkspace();
  const count = waiting.size;
  if (count === 0) return null;
  return (
    <Hint
      label={waitingLabel(count)}
      render={
        <span
          className="badge wp-count"
          data-status="waiting"
          role="status"
          aria-label={waitingLabel(count)}
        />
      }
    >
      {count}
    </Hint>
  );
}

export function WaitingRail() {
  const { waiting } = useWorkspace();
  const count = waiting.size;
  if (count === 0) return null;
  return (
    <Hint
      label={waitingLabel(count)}
      side="right"
      render={
        <span
          className="wp-rail-dot"
          data-status="waiting"
          role="status"
          aria-label={waitingLabel(count)}
        />
      }
    >
      {count}
    </Hint>
  );
}

async function exportVersion(id: string, version: number, toast: Pick<ToastApi, "danger">) {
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
  } catch (caught) {
    toast.danger(messageOf(caught));
  }
}

export function WorkflowsPane() {
  const { list, items, route, actions, workflowId } = useWorkspace();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const newButton = useRef<HTMLButtonElement | null>(null);
  const toast = useToast();
  const deletion = useDeleteWorkflow(actions.remove);
  const [tooltip] = useState(() => createTooltipController<string>());
  const view = { ...list, ...(items === null ? {} : { data: items }) } as typeof list;
  return (
    <>
      <div className="wp-head">
        <Button
          ref={newButton}
          data-variant="secondary"
          onClick={actions.createNew}
          disabled={actions.busy}
        >
          <Icon name="plus" />
          New
        </Button>
        <Button
          data-variant="secondary"
          onClick={() => fileInput.current?.click()}
          disabled={actions.busy}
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
            if (file !== undefined) void actions.importWorkflow(file);
            event.target.value = "";
          }}
        />
      </div>
      <div ref={listRef} className="wp-list" onScroll={() => tooltip.close()}>
        <WorkflowTree
          list={view}
          activeId={workflowId}
          openedVersion={route.kind === "workflow" ? route.version : null}
          busy={actions.busy}
          tooltip={tooltip}
          onRetry={list.refetch}
          onDuplicate={actions.duplicate}
          onRename={actions.renameById}
          onDelete={deletion.ask}
          onExportVersion={(id, version) => void exportVersion(id, version, toast)}
        />
      </div>
      <DeleteDialog
        open={deletion.open}
        view={deletion.view}
        finalFocus={() =>
          listRef.current?.querySelector<HTMLElement>("a[data-open], a") ?? newButton.current
        }
        onCancel={deletion.cancel}
        onConfirm={() => void deletion.confirm()}
      />
    </>
  );
}

export function RunsPane({ active }: { readonly active: boolean }) {
  const { list, runList, waiting, runId } = useWorkspace();
  const names = useMemo(
    () => new Map((list.data ?? []).map((item) => [item.id, item.name])),
    [list.data],
  );
  const { refetch } = runList;
  useEffect(() => {
    if (active) refetch();
  }, [active, refetch]);
  return (
    <div className="wp-list">
      <RunsTab model={runList} waiting={waiting} names={names} activeRunId={runId} />
    </div>
  );
}

type NameTooltip = ReturnType<typeof createTooltipController<string>>;

interface WorkflowTreeProps extends GroupActions {
  readonly list: FetchState<readonly WorkflowSummary[]>;
  readonly activeId: string | null;
  readonly openedVersion: number | null;
  readonly tooltip: NameTooltip;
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
  const { list, activeId, openedVersion, tooltip, onRetry } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<{ at: string | null; id: string } | null>(null);
  const collapsedId = collapsed !== null && collapsed.at === activeId ? collapsed.id : null;
  const expandedId = collapsedId === activeId ? null : activeId;

  const handleToggle = (item: WorkflowSummary) => {
    tooltip.close();
    if (item.id === activeId && expandedId === item.id) {
      setCollapsed({ at: activeId, id: item.id });
      return;
    }
    if (item.id === activeId && expandedId !== item.id) {
      setCollapsed(null);
      return;
    }
    navigate({
      kind: "workflow",
      id: item.id,
      version: item.latest_version,
      runId: null,
      node: null,
    });
  };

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
    <>
      <ul className="wp-groups" aria-label="Workflows">
        {list.data.map((item) => (
          <WorkflowGroup
            key={item.id}
            item={item}
            activeId={activeId}
            openedVersion={openedVersion}
            expanded={expandedId === item.id}
            renaming={renaming === item.id}
            tooltip={tooltip}
            onToggle={handleToggle}
            onRenameStart={setRenaming}
            busy={props.busy}
            onDuplicate={props.onDuplicate}
            onRename={props.onRename}
            onDelete={props.onDelete}
            {...(props.onExportVersion ? { onExportVersion: props.onExportVersion } : {})}
          />
        ))}
      </ul>
      <Tooltip
        controller={tooltip}
        onOpenChange={(open, details) => {
          if (!open) return;
          const target = details.event?.target;
          if (!(target instanceof Element)) return;
          const span = target.closest(".wp-group-link")?.querySelector(".wp-name");
          if (span && span.scrollWidth <= span.clientWidth) details.cancel();
        }}
      >
        <TooltipContent<string> side="right">{(state) => state.payload}</TooltipContent>
      </Tooltip>
    </>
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
  readonly expanded: boolean;
  readonly renaming: boolean;
  readonly tooltip: NameTooltip;
  readonly onToggle: (item: WorkflowSummary) => void;
  readonly onRenameStart: (id: string | null) => void;
}

const plainClick = (event: React.MouseEvent): boolean =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0);

function hrefOf(id: string, version: number | null): string {
  return `/workflow/w/${encodeURIComponent(id)}${version === null ? "" : `?v=${version}`}`;
}

function openOnClick(id: string, version: number | null) {
  return (event: React.MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    navigate({ kind: "workflow", id, version, runId: null, node: null });
  };
}

function Header(props: WorkflowGroupProps) {
  const { item, activeId, busy, expanded, renaming, tooltip, onToggle } = props;
  const active = item.id === activeId;
  if (renaming) {
    return (
      <div className="wp-group-head" data-renaming="">
        <InlineRename
          name={item.name}
          label={`Rename ${item.name}`}
          onRename={(name) => props.onRename(item.id, name)}
          onClose={() => props.onRenameStart(null)}
        />
      </div>
    );
  }
  const latest = item.latest_version;
  const current = latest === null && active;
  return (
    <div className="wp-group-head" data-active={active ? "" : undefined}>
      <TooltipTrigger
        controller={tooltip}
        payload={item.name}
        render={
          <a
            className="nav-link wp-link wp-group-link"
            data-open={current ? "" : undefined}
            href={hrefOf(item.id, latest)}
            aria-current={current ? "true" : undefined}
            aria-expanded={expanded}
            onClick={(event) => {
              if (!plainClick(event)) return;
              event.preventDefault();
              onToggle(item);
            }}
          />
        }
      >
        <Icon name="chevronRight" size={12} className="wp-chevron" />
        <span className="wp-name">{item.name}</span>
        {item.waiting_runs > 0 ? (
          <span
            className="wp-waiting-dot"
            data-status="waiting"
            role="img"
            aria-label={waitingLabel(item.waiting_runs)}
            title={waitingLabel(item.waiting_runs)}
          />
        ) : null}
      </TooltipTrigger>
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
  readonly tooltip: NameTooltip;
  readonly onDuplicate: (source: DuplicateSource) => void;
  readonly onExport: (id: string, version: number) => void;
}

function VersionRow({
  item,
  entry,
  current,
  busy,
  tooltip,
  onDuplicate,
  onExport,
}: VersionRowProps) {
  const click = openOnClick(item.id, entry.version);
  return (
    <li className="wp-item" data-row="version">
      <a
        className="nav-link wp-link"
        data-open={current ? "" : undefined}
        href={hrefOf(item.id, entry.version)}
        aria-current={current ? "true" : undefined}
        onClick={(event) => {
          tooltip.close();
          click(event);
        }}
      >
        <span className="wp-name">v{entry.version}</span>
        <span className="wp-version">{formatTimestamp(entry.created_at)}</span>
      </a>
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
  const { item, activeId, openedVersion, busy, tooltip, onDuplicate, rows } = props;
  const effectiveVersion = openedVersion ?? item.latest_version;
  return (
    <ul className="wp-versions" aria-label={`${item.name} versions`}>
      {rows.map((entry) => (
        <VersionRow
          key={entry.version}
          item={item}
          entry={entry}
          current={item.id === activeId && entry.version === effectiveVersion}
          busy={busy}
          tooltip={tooltip}
          onDuplicate={onDuplicate}
          onExport={(id, version) => props.onExportVersion?.(id, version)}
        />
      ))}
    </ul>
  );
}

function WorkflowGroup(props: WorkflowGroupProps) {
  const { item, expanded } = props;
  const groupRef = useRef<HTMLLIElement>(null);
  const scrolledRef = useRef(false);
  const versions = useFetch(
    expanded ? () => api.versions(item.id) : null,
    `versions:${item.id}:${item.latest_version}`,
  );
  const rows = versions.data === null ? null : sortVersions(versions.data);
  useEffect(() => {
    if (!expanded) {
      scrolledRef.current = false;
      return;
    }
    if (rows !== null && !scrolledRef.current && !document.querySelector('[role="menu"]')) {
      scrolledRef.current = true;
      groupRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }, [expanded, rows]);
  return (
    <li className="wp-group" data-group={item.id} ref={groupRef}>
      <Header {...props} />
      {!expanded ? null : rows === null ? (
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
        href={`/workflow/w/${encodeURIComponent(workflowId)}?run=${encodeURIComponent(row.runId)}`}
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
  if (runs.length === 0 && model.refreshError === null) {
    return (
      <EmptyState icon="run" title="No runs">
        Runs appear here after you start one.
      </EmptyState>
    );
  }
  return (
    <>
      {model.refreshError === null ? null : (
        <div className="stack-tight">
          <Callout tone="danger" title="Could not refresh runs">
            {model.refreshError}
          </Callout>
          <Button data-variant="secondary" onClick={model.refetch}>
            Retry
          </Button>
        </div>
      )}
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
      {model.moreError === null ? null : (
        <Button data-variant="secondary" onClick={model.loadMore}>
          Retry
        </Button>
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
  readonly open: boolean;
  readonly view: DeleteView | null;
  readonly finalFocus: () => HTMLElement | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function DeleteDialog({ open, view, finalFocus, onCancel, onConfirm }: DeleteDialogProps) {
  const name = view?.name ?? null;
  const error = view?.error ?? null;
  const pending = view?.pending ?? false;
  return (
    <AlertDialog
      open={open}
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
      <AlertDialogContent finalFocus={finalFocus}>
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

function useDeleteWorkflow(onRemove: (id: string, name: string) => Promise<string | null>) {
  const [state, setState] = useState<DeleteState>(CLOSED);
  const ask = (id: string, name: string) => setState(askDelete({ id, name }));
  const cancel = () => setState(cancelDelete);
  const confirm = async () => {
    if (state.kind !== "asking") return;
    const { target } = state;
    setState(startDelete(target));
    setState(finishDelete(target, await onRemove(target.id, target.name)));
  };
  return { open: state.kind !== "closed", view: deleteView(state), ask, cancel, confirm };
}
