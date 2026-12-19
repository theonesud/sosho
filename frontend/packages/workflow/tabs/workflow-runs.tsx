import { Button } from "@ui-sdk/react/button";
import { navigate } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import type { PanelStatus } from "../parts/status-badge";
import type { RunRow } from "./run-list";

const STATUS_LABEL: Readonly<Record<PanelStatus, string>> = {
  running: "Running",
  waiting: "Waiting for input",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

interface RunLinkProps {
  readonly row: RunRow;
  readonly current: boolean;
  readonly showName: boolean;
}

export function RunLink({ row, current, showName }: RunLinkProps) {
  const { workflowId } = row;
  return (
    <li>
      <a
        className="nav-link wp-link wp-run-link"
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
        <span
          className="wp-run-dot"
          data-status={row.status}
          role="img"
          aria-label={STATUS_LABEL[row.status]}
        />
        <span className="wp-name">{showName ? row.name : formatTimestamp(row.startedAt)}</span>
        {showName ? (
          <span className="wp-version">{formatTimestamp(row.startedAt)}</span>
        ) : (
          <span className="wp-version">v{row.version}</span>
        )}
      </a>
    </li>
  );
}

interface RunsOfProps {
  readonly name: string;
  readonly rows: readonly RunRow[];
  readonly activeRunId: string | null;
  readonly canShowMore: boolean;
  readonly onShowMore: () => void;
}

export function RunsOfWorkflow({ name, rows, activeRunId, canShowMore, onShowMore }: RunsOfProps) {
  if (rows.length === 0 && !canShowMore) {
    return <p className="muted wp-note">No runs yet.</p>;
  }
  return (
    <>
      <ul className="wp-runs" aria-label={`${name} runs`}>
        {rows.map((row) => (
          <RunLink key={row.runId} row={row} current={row.runId === activeRunId} showName={false} />
        ))}
      </ul>
      {canShowMore ? (
        <Button data-variant="ghost" className="wp-more-runs" onClick={onShowMore}>
          Show more
        </Button>
      ) : null}
    </>
  );
}

interface RunningGroupProps {
  readonly rows: readonly RunRow[];
  readonly activeRunId: string | null;
}

export function RunningGroup({ rows, activeRunId }: RunningGroupProps) {
  if (rows.length === 0) return null;
  return (
    <section className="wp-running" aria-label="Running">
      <h3 className="wp-section-title">Running</h3>
      <ul className="wp-groups">
        {rows.map((row) => (
          <RunLink key={row.runId} row={row} current={row.runId === activeRunId} showName />
        ))}
      </ul>
    </section>
  );
}
