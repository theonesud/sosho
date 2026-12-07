import { API_PREFIX } from "../../../shell/api/paths";
import { parseFrames } from "../../../shell/lib/sse";
import { WORKFLOW_PATH } from "../api/paths";
import { eventSchema, type RunEvent } from "../model/schema/run";

export const eventsUrl = (runId: string): string =>
  `${API_PREFIX}${WORKFLOW_PATH}/runs/${encodeURIComponent(runId)}/events`;

export const streamHeaders = (last: number): Record<string, string> => ({
  "Last-Event-ID": String(last),
  Accept: "text/event-stream",
});

export const streamStatusText = (status: number): string =>
  `The event stream answered HTTP ${status}.`;

export class StreamStatusError extends Error {
  constructor(readonly status: number) {
    super(streamStatusText(status));
  }
}

export interface ChunkResult {
  readonly rest: string;
  readonly events: readonly RunEvent[];
  readonly ended: boolean;
}

export function readChunk(buffer: string): ChunkResult {
  const parsed = parseFrames(buffer);
  const events: RunEvent[] = [];
  for (const frame of parsed.frames) {
    if (frame.event === "end") return { rest: parsed.rest, events, ended: true };
    if (frame.data !== "") events.push(eventSchema.parse(JSON.parse(frame.data)));
  }
  return { rest: parsed.rest, events, ended: false };
}

export async function streamRun(
  runId: string,
  last: number,
  onEvent: (event: RunEvent) => void,
  signal: AbortSignal,
): Promise<"ended" | "dropped"> {
  const response = await fetch(eventsUrl(runId), { headers: streamHeaders(last), signal });
  if (!response.ok || response.body === null) throw new StreamStatusError(response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return "dropped";
    const result = readChunk(buffer + decoder.decode(chunk.value, { stream: true }));
    buffer = result.rest;
    for (const event of result.events) onEvent(event);
    if (result.ended) return "ended";
  }
}
