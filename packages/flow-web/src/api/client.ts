import { z } from "zod";
import type { JsonValue } from "./json";
import { API_PREFIX } from "./paths";
import {
  type HumanRequest,
  humanRequestSchema,
  type RunDetail,
  type RunRecord,
  rerunStartedSchema,
  runDetailSchema,
  runRecordSchema,
  runRefSchema,
} from "./run-schema";
import {
  type CodeItem,
  type CodeParse,
  codeItemSchema,
  codeParseSchema,
  errorEnvelopeSchema,
  type LibraryItem,
  libraryItemSchema,
  type Problem,
  type Prompt,
  problemSchema,
  promptSchema,
  type Role,
  roleSchema,
  type SaveResponse,
  type Skill,
  saveResponseSchema,
  skillSchema,
  summarySchema,
  type Tool,
  toolSchema,
  versionRecordSchema,
  type Workflow,
  type WorkflowSummary,
} from "./schema";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly currentVersion: number | null;
  readonly problems: readonly unknown[];
  readonly inputs: readonly unknown[];

  constructor(
    status: number,
    code: string,
    message: string,
    currentVersion: number | null,
    problems: readonly unknown[],
    inputs: readonly unknown[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.currentVersion = currentVersion;
    this.problems = problems;
    this.inputs = inputs;
  }
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  try {
    const parsed = errorEnvelopeSchema.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { code, message, current_version, problems, inputs } = parsed.data.error;
      return new ApiError(
        response.status,
        code,
        message,
        current_version ?? null,
        problems ?? [],
        inputs ?? [],
      );
    }
  } catch {
    return new ApiError(response.status, "http_error", `HTTP ${response.status}`, null, []);
  }
  return new ApiError(response.status, "http_error", `HTTP ${response.status}`, null, []);
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: { readonly method: string; readonly body: unknown },
): Promise<T> {
  const response = await fetch(`${API_PREFIX}${path}`, {
    method: init?.method ?? "GET",
    ...(init
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }
      : {}),
  });
  if (!response.ok) throw await failure(response);
  return schema.parse(await response.json());
}

async function requestEmpty(
  path: string,
  init: { readonly method: string; readonly body?: unknown },
) {
  const response = await fetch(`${API_PREFIX}${path}`, {
    method: init.method,
    ...(init.body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
  });
  if (!response.ok) throw await failure(response);
}

export function workflowProblems(error: ApiError): readonly Problem[] {
  const parsed = z.array(problemSchema).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

export function codeProblems(error: ApiError): readonly string[] {
  const parsed = z.array(z.string()).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

const versionSummarySchema = z.object({ version: z.number(), created_at: z.string() });
export type VersionSummary = z.infer<typeof versionSummarySchema>;
const versionList = z.array(versionSummarySchema);

const inputProblemSchema = z.object({ port: z.string(), message: z.string() });
export type InputProblem = z.infer<typeof inputProblemSchema>;

export function inputProblems(error: ApiError): readonly InputProblem[] {
  const parsed = z.array(inputProblemSchema).safeParse(error.inputs);
  return parsed.success ? parsed.data : [];
}

export function replyProblems(error: ApiError): readonly string[] {
  const parsed = z.array(z.string()).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

const rerunReply = z.union([humanRequestSchema, rerunStartedSchema]);
const enc = encodeURIComponent;

export const api = {
  listWorkflows: (): Promise<WorkflowSummary[]> => request("/workflows", z.array(summarySchema)),
  createWorkflow: (id: string, name: string): Promise<WorkflowSummary> =>
    request("/workflows", summarySchema, { method: "POST", body: { id, name } }),
  renameWorkflow: (id: string, name: string): Promise<WorkflowSummary> =>
    request(`/workflows/${encodeURIComponent(id)}`, summarySchema, {
      method: "PATCH",
      body: { name },
    }),
  deleteWorkflow: (id: string): Promise<void> =>
    requestEmpty(`/workflows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listAllRuns: (limit: number): Promise<RunRecord[]> =>
    request(`/runs?limit=${limit}`, z.array(runRecordSchema)),
  latest: (id: string) =>
    request(`/workflows/${encodeURIComponent(id)}/latest`, versionRecordSchema),
  version: (id: string, version: number) =>
    request(`/workflows/${encodeURIComponent(id)}/versions/${version}`, versionRecordSchema),
  versions: (id: string): Promise<VersionSummary[]> =>
    request(`/workflows/${encodeURIComponent(id)}/versions`, versionList),
  summary: (id: string): Promise<WorkflowSummary> =>
    request(`/workflows/${encodeURIComponent(id)}`, summarySchema),
  save: (id: string, workflow: Workflow, baseVersion: number): Promise<SaveResponse> =>
    request(`/workflows/${encodeURIComponent(id)}/versions`, saveResponseSchema, {
      method: "POST",
      body: { workflow, base_version: baseVersion },
    }),
  library: (): Promise<LibraryItem[]> => request("/catalog/library", z.array(libraryItemSchema)),
  roles: (): Promise<Role[]> => request("/catalog/roles", z.array(roleSchema)),
  skills: (): Promise<Skill[]> => request("/catalog/skills", z.array(skillSchema)),
  prompts: (): Promise<Prompt[]> => request("/catalog/prompts", z.array(promptSchema)),
  tools: (): Promise<Tool[]> => request("/catalog/tools", z.array(toolSchema)),
  parseCode: (code: string): Promise<CodeParse> =>
    request("/library/code/parse", codeParseSchema, { method: "POST", body: { code } }),
  saveCode: (id: string, name: string, description: string, code: string): Promise<CodeItem> =>
    request("/library/code", codeItemSchema, {
      method: "POST",
      body: { id, name, description, code },
    }),
  startRun: (id: string, version: number, inputs: Readonly<Record<string, JsonValue>>) =>
    request(`/workflows/${enc(id)}/runs`, runRefSchema, {
      method: "POST",
      body: { version, inputs },
    }),
  listRuns: (id: string): Promise<RunRecord[]> =>
    request(`/workflows/${enc(id)}/runs?limit=50`, z.array(runRecordSchema)),
  run: (runId: string): Promise<RunDetail> => request(`/runs/${enc(runId)}`, runDetailSchema),
  cancelRun: (runId: string): Promise<RunDetail> =>
    request(`/runs/${enc(runId)}/cancel`, runDetailSchema, { method: "POST", body: {} }),
  resumeRun: (runId: string): Promise<RunDetail> =>
    request(`/runs/${enc(runId)}/resume`, runDetailSchema, { method: "POST", body: {} }),
  rerun: (runId: string, nodeId: string) =>
    request(`/runs/${enc(runId)}/nodes/${enc(nodeId)}/rerun`, rerunReply, {
      method: "POST",
      body: {},
    }),
  runRequests: (runId: string): Promise<HumanRequest[]> =>
    request(`/runs/${enc(runId)}/human/requests`, z.array(humanRequestSchema)),
  pendingRequests: (): Promise<HumanRequest[]> =>
    request("/human/requests", z.array(humanRequestSchema)),
  reply: (requestId: string, values: Readonly<Record<string, JsonValue>>): Promise<HumanRequest> =>
    request(`/human/requests/${enc(requestId)}/reply`, humanRequestSchema, {
      method: "POST",
      body: { values },
    }),
  reject: (requestId: string): Promise<HumanRequest> =>
    request(`/human/requests/${enc(requestId)}/reject`, humanRequestSchema, {
      method: "POST",
      body: {},
    }),
  codeVersion: (id: string, version: number): Promise<CodeItem> =>
    request(`/library/code/${encodeURIComponent(id)}/versions/${version}`, codeItemSchema),
};
