import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useEffect, useState } from "react";
import { Icon } from "../../../shell/ui/primitives";
import { api } from "../api/client";
import type { RunRecord } from "../model/schema/run";
import { formatDuration, STATUS_LABELS } from "../parts/values";

interface Props {
  readonly workflowId: string;
  readonly currentRunId: string | null;
  readonly disabled: boolean;
  readonly onOpen: (runId: string) => void;
}

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly runs: readonly RunRecord[] };

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function RunHistory({ workflowId, currentRunId, disabled, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setListing({ kind: "loading" });
    api
      .listRuns(workflowId)
      .then((runs) => live && setListing({ kind: "ready", runs }))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The runs did not load.";
        if (live) setListing({ kind: "failed", message });
      });
    return () => {
      live = false;
    };
  }, [open, workflowId]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  data-variant="ghost"
                  data-icon=""
                  aria-label="Run history"
                  disabled={disabled}
                />
              }
            />
          }
        >
          <Icon name="history" />
        </TooltipTrigger>
        <TooltipContent side="bottom">Run history</TooltipContent>
      </Tooltip>
      <PopoverContent className="history">
        <h3 className="popover-title">Runs</h3>
        {listing.kind === "loading" ? <p className="muted">Loading</p> : null}
        {listing.kind === "failed" ? <p className="form-error">{listing.message}</p> : null}
        {listing.kind === "ready" && listing.runs.length === 0 ? (
          <p className="muted">No run yet.</p>
        ) : null}
        {listing.kind === "ready" ? (
          <ul className="history-list">
            {listing.runs.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  className="history-row"
                  data-current={run.id === currentRunId ? "" : undefined}
                  onClick={() => {
                    setOpen(false);
                    onOpen(run.id);
                  }}
                >
                  <span
                    className="status-dot"
                    data-status={run.status === "running" ? "running" : run.status}
                  />
                  <span>{when(run.started_at)}</span>
                  <span className="muted">v{run.version}</span>
                  <span className="muted">{STATUS_LABELS[run.status]}</span>
                  <span className="history-duration muted">
                    {formatDuration(run.started_at, run.finished_at, Date.now())}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
