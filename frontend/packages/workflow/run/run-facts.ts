import type { RunFile, StopCode, StopReason, Tokens } from "../model/schema/run";
import type { PanelStatus } from "../parts/status-badge";

const STOP_TEXT: Readonly<Record<StopCode, string>> = {
  completed: "The run finished.",
  failed: "The run failed.",
  rejected: "A person rejected a request.",
  cancelled: "A person cancelled the run.",
  stopped: "A person stopped the run.",
};

export interface StopLine {
  readonly text: string;
  readonly tone: "ok" | "danger" | "warning";
  readonly detail: string | null;
}

export function stopLine(reason: StopReason | null): StopLine | null {
  if (reason === null) return null;
  const tone = reason.code === "completed" ? "ok" : reason.code === "failed" ? "danger" : "warning";
  return { text: STOP_TEXT[reason.code], tone, detail: reason.error };
}

export function chipLabel(code: StopCode | null): string | null {
  if (code === "rejected") return "Rejected";
  if (code === "stopped") return "Stopped";
  return null;
}

export function emptyOutputsText(running: boolean): string {
  return running ? "This run has no outputs yet." : "This run gave no outputs.";
}

export function tokensText(tokens: Tokens | null): string | null {
  const total = tokens?.total.total_tokens ?? 0;
  if (total <= 0) return null;
  return `${total.toLocaleString("en-US")} tokens`;
}

export function usageText(
  usage: { readonly total_tokens: number } | null | undefined,
): string | null {
  const total = usage?.total_tokens ?? 0;
  return total > 0 ? `${total.toLocaleString("en-US")} tokens` : null;
}

export type FileKind = "json" | "text" | "image" | "download";

const TEXT_EXTENSIONS = [
  "txt",
  "md",
  "log",
  "csv",
  "tsv",
  "yaml",
  "yml",
  "xml",
  "html",
  "py",
  "ts",
];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"];

export const MAX_INLINE_BYTES = 1_000_000;

export function fileKind(file: Pick<RunFile, "media_type" | "name" | "size">): FileKind {
  const type = file.media_type.toLowerCase().split(";")[0]?.trim() ?? "";
  const extension = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toLowerCase() : "";
  const isJson = type === "application/json" || extension === "json";
  const isText = type.startsWith("text/") || TEXT_EXTENSIONS.includes(extension);
  if ((isJson || isText) && file.size > MAX_INLINE_BYTES) return "download";
  if (isJson) return "json";
  if (IMAGE_TYPES.includes(type)) return "image";
  return isText ? "text" : "download";
}

export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function drawnSource(stored: unknown): "stored" | "version" {
  return stored === null ? "version" : "stored";
}

export function startNode(
  prefix: readonly string[],
  route: string | null,
  failed: string | null,
): string | null {
  const node = route ?? failed;
  return node === null ? null : [...prefix, node].join("/");
}

export interface Notice {
  readonly title: string;
  readonly body: string;
}

const ENDED: readonly PanelStatus[] = ["succeeded", "failed", "cancelled"];

export function noticeFor(
  previous: PanelStatus | null,
  next: PanelStatus | null,
  name: string,
  permission: string,
): Notice | null {
  if (permission !== "granted" || previous === null || next === null || previous === next) {
    return null;
  }
  if (next === "waiting") return { title: name, body: "A run waits for you." };
  if (!ENDED.includes(next) || ENDED.includes(previous)) return null;
  const body = next === "succeeded" ? "A run finished." : `A run ${next}.`;
  return { title: name, body };
}
