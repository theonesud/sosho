import { useEffect, useState } from "react";
import { IconTip } from "../../../shell/ui/primitives";
import type { RunAvailability } from "../parts/run-state";
import { type PanelStatus, RunStatusBadge } from "../parts/status-badge";
import type { StopLine } from "./run-facts";

export interface RunBarProps {
  readonly status: PanelStatus | null;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly actions: RunAvailability;
  readonly busy: boolean;
  readonly stop: StopLine | null;
  readonly chip: string | null;
  readonly tokens: string | null;
  readonly notify: "ask" | "on" | "blocked";
  readonly onResume: () => void;
  readonly onResults: () => void;
  readonly onNotify: () => void;
}

const isTerminal = (status: PanelStatus | null): boolean =>
  status === "succeeded" || status === "failed" || status === "cancelled";

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${seconds}s`;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function Elapsed({
  status,
  createdAt,
  updatedAt,
}: Pick<RunBarProps, "status" | "createdAt" | "updatedAt">) {
  const live = !isTerminal(status);
  const now = useNow(live);
  if (createdAt === null) return null;
  const end = live ? now : (updatedAt ?? createdAt);
  return (
    <span className="hud-elapsed mono muted" role="timer" aria-label="Elapsed time">
      {formatElapsed(end - createdAt)}
    </span>
  );
}

export function RunBar(props: RunBarProps) {
  const { status, actions, busy } = props;
  return (
    <>
      {status ? (
        <RunStatusBadge status={status} label={props.chip} />
      ) : (
        <span className="badge">Run mode</span>
      )}
      <Elapsed status={status} createdAt={props.createdAt} updatedAt={props.updatedAt} />
      {props.stop ? (
        <span
          className="hud-stop"
          data-tone={props.stop.tone}
          title={props.stop.detail ?? undefined}
        >
          {props.stop.text}
        </span>
      ) : null}
      {props.tokens ? <span className="hud-tokens mono muted">{props.tokens}</span> : null}
      <IconTip icon="list" label="Results" onClick={props.onResults} />
      {props.notify === "ask" ? (
        <IconTip icon="bell" label="Notify me when a run waits or ends" onClick={props.onNotify} />
      ) : null}
      {actions.resume ? (
        <IconTip icon="refresh" label="Resume" disabled={busy} onClick={props.onResume} />
      ) : null}
    </>
  );
}
