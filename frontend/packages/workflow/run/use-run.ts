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
import { streamRun } from "./stream";

const RETRY_MS = 1000;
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

function useStream(runId: string) {
  const [state, dispatch] = useReducer(reduceStream, runId, initialStream);
  const [epoch, setEpoch] = useState(0);
  const last = useRef(0);
  last.current = state.lastSeq;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the epoch restarts the stream
  useEffect(() => {
    const control = new AbortController();
    const run = async () => {
      while (!control.signal.aborted) {
        try {
          const outcome = await streamRun(
            runId,
            last.current,
            (event) => {
              last.current = lastSeqAfter(last.current, event);
              dispatch({ type: "event", event });
            },
            control.signal,
          );
          if (outcome === "ended") return dispatch({ type: "ended" });
        } catch {
          if (control.signal.aborted) return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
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
  const { state, reopen } = useStream(runId);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [requests, setRequests] = useState<readonly HumanRequest[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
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
        .then((value) => live && setDetail(value))
        .catch((error: unknown) => {
          if (live) setFailure(error instanceof Error ? error.message : "The run did not load.");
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
      .then((value) => live && setRequests(value))
      .catch((error: unknown) => {
        if (live) setFailure(error instanceof Error ? error.message : "Requests did not load.");
      });
    return () => {
      live = false;
    };
  }, [runId, waiting, settled, tick]);

  return { state, detail, requests, now, failure, reopen, refresh };
}
