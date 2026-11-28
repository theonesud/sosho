import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { getRun, listRuns, openRunEvents } from "../api/client";
import type { RunEvent, RunSummary } from "../api/schema";
import { isMuted } from "../state/storage";
import {
  type FetchTicket,
  initialRunState,
  isCurrentTicket,
  isTerminal,
  nodeStatuses,
  runReducer,
  runStatus,
  unexplained,
} from "./run-state";

export type Link = "connecting" | "live" | "polling" | "ended";

const POLL_MS = 2000;
const REFRESH_MS = 150;
const HUMAN_REFRESH_MS = 400;

function mustRefresh(event: RunEvent): number | null {
  if (event.type === "node_finished" || event.type === "node_failed") return REFRESH_MS;
  if (event.type === "run_finished") return 0;
  return null;
}

const NO_IDS: ReadonlySet<string> = new Set();

export function useRun(runId: string | null) {
  const [humanIds, setHumanIds] = useState(NO_IDS);
  const [state, dispatch] = useReducer(runReducer, initialRunState);
  const [link, setLink] = useState<Link>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const latest = useRef(state);
  latest.current = state;
  const humans = useRef(humanIds);
  humans.current = humanIds;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = useRef<FetchTicket>({ runId, generation: 0 });
  const abort = useRef(new AbortController());

  const refresh = useCallback(async () => {
    if (runId === null) return;
    const ticket: FetchTicket = { runId, generation: open.current.generation };
    try {
      const detail = await getRun(runId, abort.current.signal);
      if (!isCurrentTicket(ticket, open.current)) return;
      dispatch({ type: "detail", detail });
      setError(null);
    } catch (caught) {
      if (!isCurrentTicket(ticket, open.current)) return;
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [runId]);

  const refreshSoon = useCallback(
    (delay: number) => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void refresh();
      }, delay);
    },
    [refresh],
  );

  useEffect(() => {
    abort.current.abort();
    abort.current = new AbortController();
    open.current = { runId, generation: open.current.generation + 1 };
    dispatch({ type: "reset" });
    setLink("connecting");
    setError(null);
    setEpoch(0);
  }, [runId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch reopens the stream after a resume
  useEffect(() => {
    if (runId === null) return;
    void refresh();
    const stream = openRunEvents(runId, {
      onOpen: () => setLink("live"),
      onEvent: (event) => {
        setLink("live");
        const surprise = unexplained(latest.current, event);
        dispatch({ type: "event", event });
        const delay = mustRefresh(event);
        if (surprise) refreshSoon(REFRESH_MS);
        else if (delay !== null) refreshSoon(delay);
        else if (event.type === "node_started" && humans.current.has(event.node)) {
          refreshSoon(HUMAN_REFRESH_MS);
        }
      },
      onEnd: () => {
        setLink("ended");
        void refresh();
      },
      onError: (reason) => {
        if (reason === "connection") setLink("polling");
      },
    });
    return () => {
      stream.close();
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [runId, epoch, refresh, refreshSoon]);

  const status = runStatus(state);
  const statuses = useMemo(() => nodeStatuses(state), [state]);
  const awaitingHuman = useMemo(
    () =>
      [...statuses].some(([id, value]) => value === "running" && humanIds.has(id)) &&
      !isTerminal(status),
    [statuses, humanIds, status],
  );
  const polling = runId !== null && !isTerminal(status) && (link === "polling" || awaitingHuman);

  useEffect(() => {
    if (!polling) return;
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [polling, refresh]);

  const reopen = useCallback(() => {
    dispatch({ type: "clearEvents" });
    setLink("connecting");
    setEpoch((value) => value + 1);
  }, []);

  return { state, status, statuses, link, error, refresh, reopen, setHumanIds };
}

const WAITING_POLL_MS = 5000;
const NO_RUNS: readonly RunSummary[] = [];

export function useWaiting() {
  const [runs, setRuns] = useState(NO_RUNS);
  const seen = useRef<ReadonlySet<string> | null>(null);

  useEffect(() => unlockAudioOnGesture(), []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let controller: AbortController | null = null;
    let alive = true;

    const poll = () => {
      controller?.abort();
      const own = new AbortController();
      controller = own;
      listRuns({ status: "waiting", limit: WAITING_LIMIT }, own.signal).then(
        (next) => {
          if (!alive || own.signal.aborted) return;
          if (newWaitingIds(seen.current, next).length > 0) playChime();
          seen.current = new Set(next.map((run) => run.run_id));
          setRuns(next);
        },
        () => undefined,
      );
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const sync = () => {
      stop();
      if (document.visibilityState !== "visible") return;
      poll();
      timer = setInterval(poll, WAITING_POLL_MS);
    };

    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      alive = false;
      stop();
      controller?.abort();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return useMemo(() => groupWaiting(runs), [runs]);
}

export const WAITING_LIMIT = 200;

export type WaitingMap = ReadonlyMap<string, readonly RunSummary[]>;

const age = (run: RunSummary): number => run.created_at ?? Number.POSITIVE_INFINITY;

export function groupWaiting(runs: readonly RunSummary[]): WaitingMap {
  const map = new Map<string, RunSummary[]>();
  for (const run of runs) {
    if (run.workflow_id === null) continue;
    const list = map.get(run.workflow_id);
    if (list) list.push(run);
    else map.set(run.workflow_id, [run]);
  }
  for (const list of map.values()) list.sort((a, b) => age(a) - age(b));
  return map;
}

export function newWaitingIds(
  previous: ReadonlySet<string> | null,
  runs: readonly RunSummary[],
): readonly string[] {
  if (previous === null) return [];
  return runs.map((run) => run.run_id).filter((id) => !previous.has(id));
}

export const waitingCount = (waiting: WaitingMap): number => {
  let total = 0;
  for (const list of waiting.values()) total += list.length;
  return total;
};

export const waitingLabel = (count: number): string =>
  count === 1 ? "1 run waits for you" : `${count} runs wait for you`;

const TONES = [660, 880] as const;
const TONE_S = 0.075;
const GAIN = 0.04;

let context: AudioContext | null = null;

function ensureContext(): void {
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") context.resume().catch(() => undefined);
  } catch {
    context = null;
  }
}

export function unlockAudioOnGesture(): () => void {
  const events = ["pointerdown", "keydown"] as const;
  const unlock = () => ensureContext();
  for (const name of events) window.addEventListener(name, unlock, { once: true });
  return () => {
    for (const name of events) window.removeEventListener(name, unlock);
  };
}

export function playChime(): void {
  if (isMuted() || context === null || context.state !== "running") return;
  const ctx = context;
  const start = ctx.currentTime;
  TONES.forEach((hz, index) => {
    const at = start + index * TONE_S;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(GAIN, at + 0.01);
    gain.gain.linearRampToValueAtTime(0, at + TONE_S);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + TONE_S);
  });
}
