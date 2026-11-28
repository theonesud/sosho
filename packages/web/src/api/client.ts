import { useCallback, useEffect, useReducer, useRef } from "react";
import { z } from "zod";
import type {
  InputRequest,
  Issue,
  RunEvent,
  RunRef,
  StartRequest,
  TriggerWebhook,
  WorkflowDraft,
} from "./schema";
import {
  catalog,
  issue,
  runDetail,
  runEvent,
  runRef,
  runSummary,
  triggerInfo,
  triggerWebhook,
  validateResponse,
  versionSummary,
  workflow,
  workflowSummary,
} from "./schema";

export type ApiErrorKind =
  | "network"
  | "http"
  | "not_found"
  | "validation"
  | "conflict"
  | "unexpected";

export interface ApiErrorInit {
  readonly kind: ApiErrorKind;
  readonly message: string;
  readonly status?: number;
  readonly body?: unknown;
  readonly issues?: readonly Issue[];
  readonly currentVersion?: number;
  readonly cause?: unknown;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly body: unknown;
  readonly issues: readonly Issue[];
  readonly currentVersion: number | null;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.body = init.body;
    this.issues = init.issues ?? [];
    this.currentVersion = init.currentVersion ?? null;
  }
}

const detailEntry = z.object({
  code: z.string(),
  message: z.string(),
  loc: z.array(z.union([z.string(), z.number()])),
});
const envelopeIssue = z.union([detailEntry, issue]);
const errorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(envelopeIssue),
    current_version: z.number().int().optional(),
  }),
});
type DetailEntry = z.infer<typeof detailEntry>;
type NodeIds = readonly { readonly id: string }[];

function describeDetail(entry: DetailEntry, nodes: NodeIds): Issue {
  const loc = entry.loc.slice(entry.loc[0] === "body" ? 1 : 0);
  const rest = loc.slice(loc[0] === "draft" ? 1 : 0);
  const index = rest[0] === "nodes" ? rest[1] : undefined;
  const node = typeof index === "number" ? (nodes[index]?.id ?? null) : null;
  const path = node === null ? rest : rest.slice(3);
  const where = path.length > 0 ? `${path.join(".")}: ` : "";
  const field = node !== null && typeof path[0] === "string" ? { field: path[0] } : {};
  return { code: entry.code, message: `${where}${entry.message}`, node, ...field };
}

export const issuesFromDetail = (
  detail: readonly DetailEntry[],
  nodes: NodeIds,
): readonly Issue[] => detail.map((entry) => describeDetail(entry, nodes));

async function readBody(response: Response): Promise<unknown> {
  const body = await response.text();
  if (body === "") return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function toIssues(entries: readonly z.infer<typeof envelopeIssue>[], nodes: NodeIds): Issue[] {
  return entries.map((entry) => ("loc" in entry ? describeDetail(entry, nodes) : entry));
}

function failure(status: number, body: unknown, nodes: NodeIds): ApiError {
  const parsed = errorBody.safeParse(body);
  const fields = parsed.success
    ? parsed.data.error
    : { code: "", message: `HTTP ${status}.`, issues: [], current_version: undefined };
  const { message, current_version: version } = fields;
  if (status === 409) {
    const init: ApiErrorInit = { kind: "conflict", message, status, body };
    return new ApiError(version === undefined ? init : { ...init, currentVersion: version });
  }
  const issues = toIssues(fields.issues, nodes);
  if (status === 422 || issues.length > 0) {
    const summary = issues.length > 0 ? "The request has invalid fields." : message;
    return new ApiError({ kind: "validation", message: summary, status, body, issues });
  }
  const kind = status === 404 ? "not_found" : "http";
  return new ApiError({ kind, message, status, body });
}

export const isNotFound = (error: unknown): boolean =>
  error instanceof ApiError && error.kind === "not_found";

interface RequestOptions<T> {
  readonly method: string;
  readonly path: string;
  readonly schema: z.ZodType<T>;
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly nodes?: NodeIds;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function send(options: RequestOptions<unknown>): Promise<Response> {
  const init: RequestInit = { method: options.method, credentials: "same-origin" };
  if (options.body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  if (options.signal) init.signal = options.signal;
  try {
    return await fetch(options.path, init);
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiError({
      kind: "network",
      message: `Cannot reach the engine at ${options.path}.`,
      cause: error,
    });
  }
}

async function request<T>(options: RequestOptions<T>): Promise<T> {
  const response = await send(options);
  const payload = await readBody(response);
  if (!response.ok) throw failure(response.status, payload, options.nodes ?? []);
  const parsed = options.schema.safeParse(payload);
  if (parsed.success) return parsed.data;
  throw new ApiError({
    kind: "unexpected",
    message: `Unexpected response from ${options.path}: ${z.prettifyError(parsed.error)}`,
    status: response.status,
    body: payload,
    cause: parsed.error,
  });
}

const enc = encodeURIComponent;
const empty = z.undefined();
const workflowList = z.array(workflowSummary).readonly();
const versionList = z.array(versionSummary).readonly();
const runList = z.array(runSummary).readonly();

export const getCatalog = (signal?: AbortSignal) =>
  request({ method: "GET", path: "/nodes", schema: catalog, signal });

export const listWorkflows = (signal?: AbortSignal) =>
  request({ method: "GET", path: "/workflows", schema: workflowList, signal });

export const createWorkflow = (body: {
  id: string;
  name: string;
  description?: string;
  draft?: WorkflowDraft;
}) =>
  request({
    method: "POST",
    path: "/workflows",
    schema: workflowSummary,
    body,
    nodes: body.draft?.nodes ?? [],
  });

export const updateWorkflow = (id: string, body: { name?: string; description?: string }) =>
  request({ method: "PATCH", path: `/workflows/${enc(id)}`, schema: workflowSummary, body });

export const deleteWorkflow = (id: string) =>
  request({ method: "DELETE", path: `/workflows/${enc(id)}`, schema: empty });

export const getWorkflow = (id: string, signal?: AbortSignal) =>
  request({ method: "GET", path: `/workflows/${enc(id)}`, schema: workflowSummary, signal });

export const listVersions = (id: string, signal?: AbortSignal) =>
  request({ method: "GET", path: `/workflows/${enc(id)}/versions`, schema: versionList, signal });

export const getVersion = (id: string, version: number, signal?: AbortSignal) =>
  request({
    method: "GET",
    path: `/workflows/${enc(id)}/versions/${version}`,
    schema: workflow,
    signal,
  });

export const saveVersion = (id: string, draft: WorkflowDraft, baseVersion: number) =>
  request({
    method: "POST",
    path: `/workflows/${enc(id)}/versions`,
    schema: workflow,
    body: { ...draft, base_version: baseVersion },
    nodes: draft.nodes,
  });

export const getTriggers = (id: string, signal?: AbortSignal) =>
  request({ method: "GET", path: `/workflows/${enc(id)}/triggers`, schema: triggerInfo, signal });

export const regenerateWebhookToken = (id: string, nodeId: string): Promise<TriggerWebhook> =>
  request({
    method: "POST",
    path: `/workflows/${enc(id)}/webhooks/${enc(nodeId)}/token`,
    schema: triggerWebhook,
  });

export const validateDraft = (draft: WorkflowDraft, workflowId = "draft", signal?: AbortSignal) =>
  request({
    method: "POST",
    path: "/validate",
    schema: validateResponse,
    body: { workflow_id: workflowId, draft },
    signal,
    nodes: draft.nodes,
  });

export const startRun = (id: string, body: StartRequest = {}) =>
  request({ method: "POST", path: `/workflows/${enc(id)}/runs`, schema: runRef, body });

export function listRuns(
  filter: { status?: string; workflowId?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (filter.status) query.set("status", filter.status);
  if (filter.workflowId) query.set("workflow_id", filter.workflowId);
  if (filter.limit !== undefined) query.set("limit", String(filter.limit));
  if (filter.offset !== undefined) query.set("offset", String(filter.offset));
  const suffix = query.size > 0 ? `?${query}` : "";
  return request({ method: "GET", path: `/runs${suffix}`, schema: runList, signal });
}

export const getRun = (runId: string, signal?: AbortSignal) =>
  request({ method: "GET", path: `/runs/${enc(runId)}`, schema: runDetail, signal });

export const sendInput = (runId: string, body: InputRequest): Promise<RunRef> =>
  request({ method: "POST", path: `/runs/${enc(runId)}/input`, schema: runRef, body });

export const cancelRun = (runId: string): Promise<RunRef> =>
  request({ method: "POST", path: `/runs/${enc(runId)}/cancel`, schema: runRef });

export const resumeRun = (runId: string): Promise<RunRef> =>
  request({ method: "POST", path: `/runs/${enc(runId)}/resume`, schema: runRef });

export const forkRun = (
  runId: string,
  body: { node_id: string; occurrence?: number },
): Promise<RunRef> =>
  request({ method: "POST", path: `/runs/${enc(runId)}/fork`, schema: runRef, body });

export interface RunEventHandlers {
  readonly onEvent: (event: RunEvent) => void;
  readonly onEnd: () => void;
  readonly onOpen?: () => void;
  readonly onError?: (reason: "connection" | "malformed") => void;
}

export interface RunEventStream {
  readonly close: () => void;
  readonly lastId: () => string;
}

const EVENT_ID = /^(\d+):(\d+)$/;

export function compareEventIds(a: string, b: string): number | null {
  const left = EVENT_ID.exec(a);
  const right = EVENT_ID.exec(b);
  if (!left || !right) return null;
  const attempt = Number(left[1]) - Number(right[1]);
  return attempt !== 0 ? attempt : Number(left[2]) - Number(right[2]);
}

export function parseRunEvent(data: string): RunEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  const event = runEvent.safeParse(parsed);
  return event.success ? event.data : null;
}

export function openRunEvents(runId: string, handlers: RunEventHandlers): RunEventStream {
  const source = new EventSource(`/runs/${encodeURIComponent(runId)}/events`, {
    withCredentials: false,
  });
  let last = "";
  let closed = false;

  const close = () => {
    closed = true;
    source.close();
  };

  source.onopen = () => handlers.onOpen?.();
  source.onmessage = (message) => {
    const id = message.lastEventId;
    if (last !== "") {
      const order = compareEventIds(id, last);
      if (order !== null && order <= 0) return;
    }
    if (compareEventIds(id, "0:0") !== null) last = id;
    const event = parseRunEvent(message.data);
    if (event) handlers.onEvent(event);
    else handlers.onError?.("malformed");
  };
  source.addEventListener("end", () => {
    close();
    handlers.onEnd();
  });
  source.onerror = () => {
    if (!closed) handlers.onError?.("connection");
  };
  return { close, lastId: () => last };
}

export type FetchState<T> =
  | { readonly status: "idle"; readonly data: null; readonly error: null }
  | { readonly status: "loading"; readonly data: T | null; readonly error: null }
  | { readonly status: "success"; readonly data: T; readonly error: null }
  | { readonly status: "error"; readonly data: T | null; readonly error: Error };

export type FetchAction<T> =
  | { readonly type: "reset" }
  | { readonly type: "start"; readonly keepData: boolean }
  | { readonly type: "success"; readonly data: T }
  | { readonly type: "failure"; readonly error: Error };

export const idleState = <T>(): FetchState<T> => ({ status: "idle", data: null, error: null });

export function fetchReducer<T>(state: FetchState<T>, action: FetchAction<T>): FetchState<T> {
  switch (action.type) {
    case "reset":
      return idleState();
    case "start":
      return { status: "loading", data: action.keepData ? state.data : null, error: null };
    case "success":
      return { status: "success", data: action.data, error: null };
    case "failure":
      return { status: "error", data: state.data, error: action.error };
  }
}

export type Fetcher<T> = (signal: AbortSignal) => Promise<T>;

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

export function useFetch<T>(fetcher: Fetcher<T> | null, cacheKey: string) {
  const [state, dispatch] = useReducer(
    (s: FetchState<T>, a: FetchAction<T>) => fetchReducer(s, a),
    idleState<T>(),
  );
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const latest = useRef(fetcher);
  latest.current = fetcher;
  const active = fetcher !== null;
  const seen = useRef({ cacheKey, tick });

  // biome-ignore lint/correctness/useExhaustiveDependencies: cacheKey and tick are the triggers
  useEffect(() => {
    const run = latest.current;
    if (run === null) {
      dispatch({ type: "reset" });
      return;
    }
    const keepData = seen.current.cacheKey === cacheKey && seen.current.tick !== tick;
    seen.current = { cacheKey, tick };
    const controller = new AbortController();
    dispatch({ type: "start", keepData });
    run(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) dispatch({ type: "success", data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) dispatch({ type: "failure", error: toError(error) });
      },
    );
    return () => controller.abort();
  }, [cacheKey, tick, active]);

  const refetch = useCallback(() => bump(), []);
  return { ...state, refetch };
}
