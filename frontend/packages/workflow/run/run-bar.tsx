import { useEffect, useState } from "react";
import { type PanelStatus, RunStatusBadge } from "../parts/status-badge";
import type { StopLine } from "./run-facts";

export interface RunBarProps {
  readonly status: PanelStatus | null;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly stop: StopLine | null;
  readonly chip: string | null;
  readonly tokens: string | null;
}

const isTerminal = (status: PanelStatus | null): boolean =>
  status === "succeeded" || status === "failed" || status === "cancelled";

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${String(seconds).padStart(2, "0")}s` : `${seconds}s`;
}

function runLabel(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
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
  const { status } = props;
  return (
    <>
      {props.createdAt === null ? null : (
        <>
          <span className="hud-crumb" aria-hidden="true">
            ›
          </span>
          <span className="hud-run-name">{runLabel(props.createdAt)}</span>
        </>
      )}
      <span className="hud-sep" aria-hidden="true" />
      {status ? (
        <RunStatusBadge status={status} label={props.chip} />
      ) : (
        <span className="badge">Run mode</span>
      )}
      <Elapsed status={status} createdAt={props.createdAt} updatedAt={props.updatedAt} />
      {props.stop && props.stop.tone !== "ok" ? (
        <span
          className="hud-stop"
          data-tone={props.stop.tone}
          title={props.stop.detail ?? undefined}
        >
          {props.stop.text}
        </span>
      ) : null}
      {props.tokens ? <span className="hud-tokens mono muted">{props.tokens}</span> : null}
    </>
  );
}
