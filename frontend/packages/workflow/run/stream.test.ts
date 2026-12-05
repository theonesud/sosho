import { describe, expect, it } from "vitest";
import {
  anyWaiting,
  initialStream,
  isStreaming,
  lastSeqAfter,
  reduceStream,
  settledCount,
} from "../parts/run-state";
import { eventsUrl, readChunk, streamHeaders, streamStatusText } from "./stream";

const frame = (raw: Record<string, unknown>) =>
  `id: ${String(raw.seq)}\nevent: message\ndata: ${JSON.stringify({ run_id: "r1", kind: "node_status", ...raw })}\n\n`;

describe("J16 run stream", () => {
  it("builds the request, reads chunked frames in order, and follows run progress to the end", () => {
    expect(eventsUrl("r 1")).toBe("/api/workflow/runs/r%201/events");
    expect(streamHeaders(7)).toEqual({ "Last-Event-ID": "7", Accept: "text/event-stream" });
    expect(streamStatusText(502)).toBe("The event stream answered HTTP 502.");

    const first = frame({ seq: 1, kind: "run_status", status: "running" });
    const second = frame({ seq: 2, node_id: "a", attempt: 1, status: "running" });
    const third = frame({ seq: 3, node_id: "a", attempt: 1, status: "waiting" });
    const cut = second.length - 10;

    let buffer = first + second.slice(0, cut);
    let result = readChunk(buffer);
    expect(result.events.map((e) => e.seq)).toEqual([1]);
    expect(result.ended).toBe(false);
    expect(result.rest).toBe(second.slice(0, cut));

    buffer = result.rest + second.slice(cut) + third;
    result = readChunk(buffer);
    expect(result.events.map((e) => e.seq)).toEqual([2, 3]);
    expect(result.rest).toBe("");

    let state = initialStream("r1");
    let last = 0;
    for (const event of [...readChunk(first).events, ...result.events, ...result.events]) {
      last = lastSeqAfter(last, event);
      state = reduceStream(state, { type: "event", event });
    }
    expect(last).toBe(3);
    expect(state.lastSeq).toBe(3);
    expect(anyWaiting(state)).toBe(true);
    expect(settledCount(state)).toBe(1);
    expect(isStreaming(state, "r1")).toBe(true);

    const done = readChunk(
      `: keep-alive\n\n${frame({ seq: 4, node_id: "a", attempt: 1, status: "done" })}event: end\ndata:\n\n${frame({ seq: 5, status: "done" })}`,
    );
    expect(done.ended).toBe(true);
    expect(done.events.map((e) => e.seq)).toEqual([4]);
    const finish = readChunk(frame({ seq: 6, kind: "run_status", status: "done" }));
    for (const event of [...done.events, ...finish.events]) {
      state = reduceStream(state, { type: "event", event });
    }
    expect(anyWaiting(state)).toBe(false);
    expect(settledCount(state)).toBe(2);
    expect(isStreaming(state, "r1")).toBe(true);
    state = reduceStream(state, { type: "ended" });
    expect(isStreaming(state, "r1")).toBe(false);
    state = reduceStream(state, { type: "reopen" });
    expect(isStreaming(state, "r1")).toBe(true);
    expect(() => readChunk("data: {bad\n\n")).toThrow();
  });
});
