import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "../api/client";
import type { HumanRequest, RunDetail } from "../model/schema/run";
import {
  anyWaiting,
  initialStream,
  isStreaming,
  lastSeqAfter,
  reduceStream,
  type StreamState,
  settledCount,
} from "../parts/run-state";
import { failureOf, NO_FAILURES, reduceFailures } from "./failures";
import { backoffMs, isPermanentStatus } from "./retry";
import { StreamStatusError, streamRun } from "./stream";

const DETAIL_DELAY_MS = 250;

export interface RunView {
  readonly state: StreamState;
  readonly detail: RunDetail | null;
  readonly requests: readonly HumanRequest[];
  readonly now: number;
  readonly failure: string | null;
  readonly reopen: () => void;
  readonly refresh: () => void;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function useStream(runId: string, onFatal: (message: string) => void, onLive: () => void) {
  const [state, dispatch] = useReducer(reduceStream, runId, initialStream);
  const fatal = useRef(onFatal);
  fatal.current = onFatal;
  const live = useRef(onLive);
  live.current = onLive;
  const [epoch, setEpoch] = useState(0);
  const last = useRef(0);
  last.current = state.lastSeq;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the epoch restarts the stream
  useEffect(() => {
    const control = new AbortController();
    const run = async () => {
      let attempt = 0;
      while (!control.signal.aborted) {
        try {
          const outcome = await streamRun(
            runId,
            last.current,
            (event) => {
              attempt = 0;
              live.current();
              last.current = lastSeqAfter(last.current, event);
              dispatch({ type: "event", event });
            },
            control.signal,
          );
          if (outcome === "ended") {
            live.current();
            return dispatch({ type: "ended" });
          }
        } catch (error) {
          if (control.signal.aborted) return;
          if (error instanceof StreamStatusError && isPermanentStatus(error.status)) {
            return fatal.current(error.message);
          }
        }
        const delay = backoffMs(attempt);
        attempt += 1;
        await new Promise<void>((resolve) => {
          const done = () => {
            window.clearTimeout(timer);
            control.signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = window.setTimeout(done, delay);
          control.signal.addEventListener("abort", done);
        });
      }
    };
    void run();
    return () => control.abort();
  }, [runId, epoch]);
  const reopen = useCallback(() => {
    dispatch({ type: "reopen" });
    setEpoch((value) => value + 1);
  }, []);
  return { state, reopen };
}

export function useRun(runId: string): RunView {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [requests, setRequests] = useState<readonly HumanRequest[]>([]);
  const [failures, dispatchFailure] = useReducer(reduceFailures, NO_FAILURES);
  const { state, reopen } = useStream(
    runId,
    (message) => dispatchFailure({ type: "failed", source: "stream", message }),
    () => dispatchFailure({ type: "loaded", source: "stream" }),
  );
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  const running = isStreaming(state, runId);
  const now = useNow(running);
  const settled = settledCount(state);
  const waiting = anyWaiting(state);

  // biome-ignore lint/correctness/useExhaustiveDependencies: settled, ended, and tick trigger a reload
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      api
        .run(runId)
        .then((value) => {
          if (!live) return;
          setDetail(value);
          dispatchFailure({ type: "loaded", source: "detail" });
        })
        .catch((error: unknown) => {
          if (!live) return;
          const message = error instanceof Error ? error.message : "The run did not load.";
          dispatchFailure({ type: "failed", source: "detail", message });
        });
    }, DETAIL_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [runId, settled, state.ended, tick]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: settled and tick trigger a reload
  useEffect(() => {
    let live = true;
    const load = waiting ? api.runRequests(runId) : Promise.resolve([]);
    load
      .then((value) => {
        if (!live) return;
        setRequests(value);
        dispatchFailure({ type: "loaded", source: "requests" });
      })
      .catch((error: unknown) => {
        if (!live) return;
        const message = error instanceof Error ? error.message : "Requests did not load.";
        dispatchFailure({ type: "failed", source: "requests", message });
      });
    return () => {
      live = false;
    };
  }, [runId, waiting, settled, tick]);

  return { state, detail, requests, now, failure: failureOf(failures), reopen, refresh };
}
