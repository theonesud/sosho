import { z } from "zod";
import { API_PREFIX } from "./paths";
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

  constructor(
    status: number,
    code: string,
    message: string,
    currentVersion: number | null,
    problems: readonly unknown[],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.currentVersion = currentVersion;
    this.problems = problems;
  }
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  try {
    const parsed = errorEnvelopeSchema.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { code, message, current_version, problems } = parsed.data.error;
      return new ApiError(response.status, code, message, current_version ?? null, problems ?? []);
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

export function workflowProblems(error: ApiError): readonly Problem[] {
  const parsed = z.array(problemSchema).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

export function codeProblems(error: ApiError): readonly string[] {
  const parsed = z.array(z.string()).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

const idList = z.array(z.number());

export const api = {
  listWorkflows: (): Promise<WorkflowSummary[]> => request("/workflows", z.array(summarySchema)),
  createWorkflow: (id: string, name: string): Promise<WorkflowSummary> =>
    request("/workflows", summarySchema, { method: "POST", body: { id, name } }),
  latest: (id: string) =>
    request(`/workflows/${encodeURIComponent(id)}/latest`, versionRecordSchema),
  version: (id: string, version: number) =>
    request(`/workflows/${encodeURIComponent(id)}/versions/${version}`, versionRecordSchema),
  versions: (id: string): Promise<number[]> =>
    request(`/workflows/${encodeURIComponent(id)}/versions`, idList),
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
  codeVersion: (id: string, version: number): Promise<CodeItem> =>
    request(`/library/code/${encodeURIComponent(id)}/versions/${version}`, codeItemSchema),
};
