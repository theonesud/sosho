import { Button } from "@ui-sdk/react/button";
import { navigate } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { Callout } from "../../../shell/ui/callout";
import { EmptyState } from "../../../shell/ui/primitives";
import { RunStatusBadge } from "../parts/status-badge";
import { type RunListModel, type RunRow, runRows } from "./run-list";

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

export function RunsTab({ model, waiting, names, activeRunId }: RunsTabProps) {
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
