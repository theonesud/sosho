import { API_PREFIX } from "../api/paths";
import { eventSchema, type RunEvent } from "../api/run-schema";
import { parseFrames } from "./events";

export async function streamRun(
  runId: string,
  last: number,
  onEvent: (event: RunEvent) => void,
  signal: AbortSignal,
): Promise<"ended" | "dropped"> {
  const response = await fetch(`${API_PREFIX}/runs/${encodeURIComponent(runId)}/events`, {
    headers: { "Last-Event-ID": String(last), Accept: "text/event-stream" },
    signal,
  });
  if (!response.ok || response.body === null) {
    throw new Error(`The event stream answered HTTP ${response.status}.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return "dropped";
    buffer += decoder.decode(chunk.value, { stream: true });
    const parsed = parseFrames(buffer);
    buffer = parsed.rest;
    for (const frame of parsed.frames) {
      if (frame.event === "end") return "ended";
      if (frame.data !== "") onEvent(eventSchema.parse(JSON.parse(frame.data)));
    }
  }
}
