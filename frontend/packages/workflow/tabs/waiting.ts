import { useEffect, useMemo, useRef, useState } from "react";
import { announce } from "../../../shell/notify/desktop";
import { api } from "../api/client";
import type { HumanRequest } from "../model/schema/run";
import { rootRunId } from "../run/root";
import { isMuted } from "./mute";

const WAITING_POLL_MS = 5000;
const NO_IDS: readonly string[] = [];

export function newWaitingIds(
  previous: ReadonlySet<string> | null,
  ids: readonly string[],
): readonly string[] {
  if (previous === null) return [];
  return ids.filter((id) => !previous.has(id));
}

export const waitingLabel = (count: number): string =>
  count === 1 ? "1 run waits for you" : `${count} runs wait for you`;

async function waitingRoots(requests: readonly HumanRequest[]): Promise<readonly string[]> {
  const ids = await Promise.all(requests.map((request) => rootRunId(request.run_id)));
  return [...new Set(ids)];
}

export interface PollGate {
  readonly start: (force: boolean) => number | null;
  readonly isCurrent: (ticket: number) => boolean;
  readonly finish: (ticket: number) => void;
}

export function createPollGate(): PollGate {
  let latest = 0;
  let inFlight = false;
  return {
    start: (force) => {
      if (inFlight && !force) return null;
      latest += 1;
      inFlight = true;
      return latest;
    },
    isCurrent: (ticket) => ticket === latest,
    finish: (ticket) => {
      if (ticket === latest) inFlight = false;
    },
  };
}

export function useWaiting(): ReadonlySet<string> {
  const [ids, setIds] = useState(NO_IDS);
  const seen = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => unlockAudioOnGesture(), []);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let alive = true;
    const gate = createPollGate();
    const poll = (force: boolean) => {
      const ticket = gate.start(force);
      if (ticket === null) return;
      api
        .pendingRequests()
        .then(waitingRoots)
        .then((next) => {
          if (!alive || !gate.isCurrent(ticket)) return;
          const fresh = newWaitingIds(seen.current, next);
          if (fresh.length > 0) playChime();
          for (const id of fresh) {
            announce({
              tone: "warning",
              text: "A run waits for you.",
              route: { kind: "home", runId: id },
              attention: true,
              dedupe: `waiting:${id}`,
            });
          }
          seen.current = new Set(next);
          setIds(next);
        })
        .catch(() => undefined)
        .finally(() => gate.finish(ticket));
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const sync = () => {
      stop();
      if (document.visibilityState !== "visible") return;
      poll(true);
      timer = setInterval(() => poll(false), WAITING_POLL_MS);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return useMemo(() => new Set(ids), [ids]);
}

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

function unlockAudioOnGesture(): () => void {
  const events = ["pointerdown", "keydown"] as const;
  const unlock = () => ensureContext();
  for (const name of events) window.addEventListener(name, unlock, { once: true });
  return () => {
    for (const name of events) window.removeEventListener(name, unlock);
  };
}

function playChime(): void {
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
