import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import {
  createTooltipController,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";
import { useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "../../../shell/frame/router";
import { InlineRename } from "../../../shell/hud/inline-rename";
import { messageOf } from "../../../shell/lib/message-of";
import { type ToastApi, useToast } from "../../../shell/lib/toast";
import type { FetchState } from "../../../shell/lib/use-fetch";
import { Callout } from "../../../shell/ui/callout";
import { EmptyState, Hint, Icon } from "../../../shell/ui/primitives";
import { api } from "../api/client";
import type { WorkflowSummary } from "../model/schema/workflow";
import type { DuplicateSource } from "./actions";
import { exportText } from "./import-file";
import { isMuted, setMuted } from "./mute";
import {
  filterWorkflows,
  RUNS_SHOWN,
  runningRows,
  runsOfWorkflow,
  visibleRuns,
} from "./panel-model";
import { type RunRow, runRows } from "./run-list";
import { RunsTab } from "./run-list-pane";
import { waitingLabel } from "./waiting";
import "../styles/panel.css";
import { DeleteDialog, NewMenu, RowMenu, useDeleteWorkflow } from "./workflow-actions";
import { RunningGroup, RunsOfWorkflow } from "./workflow-runs";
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
  const { list, items, actions, workflowId, runList, waiting, runId } = useWorkspace();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const newButton = useRef<HTMLButtonElement | null>(null);
  const toast = useToast();
  const deletion = useDeleteWorkflow(actions.remove);
  const [tooltip] = useState(() => createTooltipController<string>());
  const [query, setQuery] = useState("");
  const view = { ...list, ...(items === null ? {} : { data: items }) } as typeof list;
  const names = useMemo(() => new Map((items ?? []).map((item) => [item.id, item.name])), [items]);
  const rows = useMemo(
    () => runRows(runList.runs ?? [], names, waiting),
    [runList.runs, names, waiting],
  );
  const live = useMemo(
    () => runningRows(rows).filter((row) => names.has(row.workflowId)),
    [rows, names],
  );
  return (
    <>
      <div className="wp-head">
        <Input
          className="wp-search"
          type="search"
          aria-label="Search workflows"
          placeholder="Search"
          value={query}
          onValueChange={(value) => setQuery(value)}
        />
        <NewMenu
          busy={actions.busy}
          buttonRef={newButton}
          onNew={actions.createNew}
          onImport={() => fileInput.current?.click()}
        />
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
        <RunningGroup rows={live} activeRunId={runId} />
        <WorkflowTree
          list={view}
          activeId={workflowId}
          query={query}
          rows={rows}
          activeRunId={runId}
          hasMoreRuns={runList.hasMore}
          busy={actions.busy}
          tooltip={tooltip}
          onRetry={list.refetch}
          onLoadMoreRuns={runList.loadMore}
          onDuplicate={actions.duplicate}
          onRename={actions.renameById}
          onDelete={deletion.ask}
          onExport={(id, version) => void exportVersion(id, version, toast)}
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
  readonly query: string;
  readonly rows: readonly RunRow[];
  readonly activeRunId: string | null;
  readonly hasMoreRuns: boolean;
  readonly tooltip: NameTooltip;
  readonly onRetry: () => void;
  readonly onLoadMoreRuns: () => void;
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
  const { list, activeId, tooltip, onRetry, query } = props;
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
  const shown = filterWorkflows(list.data, query);
  return (
    <>
      {shown.length === 0 ? <p className="muted wp-note">No workflow matches.</p> : null}
      <ul className="wp-groups" aria-label="Workflows">
        {shown.map((item) => (
          <WorkflowGroup
            key={item.id}
            item={item}
            activeId={activeId}
            runs={runsOfWorkflow(props.rows, item.id)}
            activeRunId={props.activeRunId}
            hasMoreRuns={props.hasMoreRuns}
            onLoadMoreRuns={props.onLoadMoreRuns}
            expanded={expandedId === item.id}
            renaming={renaming === item.id}
            tooltip={tooltip}
            onToggle={handleToggle}
            onRenameStart={setRenaming}
            busy={props.busy}
            onDuplicate={props.onDuplicate}
            onRename={props.onRename}
            onDelete={props.onDelete}
            onExport={props.onExport}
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
  readonly onExport: (id: string, version: number) => void;
}

interface WorkflowGroupProps extends GroupActions {
  readonly item: WorkflowSummary;
  readonly activeId: string | null;
  readonly expanded: boolean;
  readonly renaming: boolean;
  readonly tooltip: NameTooltip;
  readonly runs: readonly RunRow[];
  readonly activeRunId: string | null;
  readonly hasMoreRuns: boolean;
  readonly onLoadMoreRuns: () => void;
  readonly onToggle: (item: WorkflowSummary) => void;
  readonly onRenameStart: (id: string | null) => void;
}

const plainClick = (event: React.MouseEvent): boolean =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0);

function hrefOf(id: string, version: number | null): string {
  return `/workflow/w/${encodeURIComponent(id)}${version === null ? "" : `?v=${version}`}`;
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
          { value: "export", label: "Export as JSON", disabled: latest === null },
          { value: "delete", label: "Delete", destructive: true },
        ]}
        onAction={(value) => {
          if (value === "rename") props.onRenameStart(item.id);
          if (value === "duplicate" && latest !== null) {
            props.onDuplicate({ id: item.id, name: item.name, version: latest });
          }
          if (value === "export" && latest !== null) props.onExport(item.id, latest);
          if (value === "delete") props.onDelete(item.id, item.name);
        }}
      />
    </div>
  );
}

function WorkflowGroup(props: WorkflowGroupProps) {
  const { item, expanded, runs, activeRunId, hasMoreRuns } = props;
  const groupRef = useRef<HTMLLIElement>(null);
  const scrolledRef = useRef(false);
  const [shown, setShown] = useState(RUNS_SHOWN);
  const rows = visibleRuns(runs, shown);
  useEffect(() => {
    if (!expanded) {
      scrolledRef.current = false;
      return;
    }
    if (!scrolledRef.current && !document.querySelector('[role="menu"]')) {
      scrolledRef.current = true;
      groupRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }, [expanded]);
  return (
    <li className="wp-group" data-group={item.id} ref={groupRef}>
      <Header {...props} />
      {expanded ? (
        <RunsOfWorkflow
          name={item.name}
          rows={rows}
          activeRunId={activeRunId}
          canShowMore={runs.length > shown || hasMoreRuns}
          onShowMore={() => {
            setShown(shown + RUNS_SHOWN);
            if (runs.length <= shown + RUNS_SHOWN) props.onLoadMoreRuns();
          }}
        />
      ) : null}
    </li>
  );
}
