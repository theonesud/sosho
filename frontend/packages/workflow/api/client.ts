import { z } from "zod";
import { ApiError, request, requestEmpty } from "../../../shell/api/http";
import { API_PREFIX } from "../../../shell/api/paths";
import { draftOf, type PortedWorkflow, withPorts } from "../model/ports";
import type { JsonValue } from "../model/schema/json";
import {
  type HumanRequest,
  humanRequestSchema,
  type RunDetail,
  type RunFile,
  type RunRecord,
  rerunStartedSchema,
  runDetailSchema,
  runFileSchema,
  runRecordSchema,
  runRefSchema,
} from "../model/schema/run";
import {
  type CheckResult,
  type CodeItem,
  type CodeParse,
  checkResultSchema,
  codeItemSchema,
  codeParseSchema,
  type LibraryItem,
  libraryItemSchema,
  type Problem,
  problemSchema,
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
  workflowSchema,
} from "../model/schema/workflow";
import { WORKFLOW_PATH } from "./paths";

export function workflowProblems(error: ApiError): readonly Problem[] {
  const parsed = z.array(problemSchema).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

export function codeProblems(error: ApiError): readonly string[] {
  const parsed = z.array(z.string()).safeParse(error.problems);
  return parsed.success ? parsed.data : [];
}

export { ApiError };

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

const renamedSchema = z.object({ workflow: workflowSchema });
const rerunReply = z.union([humanRequestSchema, rerunStartedSchema]);
const enc = encodeURIComponent;

export interface CallSpec {
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
}

const get = (path: string): CallSpec => ({ method: "GET", path });
const post = (path: string, body: unknown): CallSpec => ({ method: "POST", path, body });

export const calls = {
  listWorkflows: () => get("/workflows"),
  createWorkflow: (id: string, name: string, workflow?: Workflow) =>
    post(
      "/workflows",
      workflow === undefined ? { id, name } : { id, name, workflow: draftOf(workflow) },
    ),
  renameWorkflow: (id: string, name: string): CallSpec => ({
    method: "PATCH",
    path: `/workflows/${enc(id)}`,
    body: { name },
  }),
  deleteWorkflow: (id: string): CallSpec => ({ method: "DELETE", path: `/workflows/${enc(id)}` }),
  listAllRuns: (limit: number) => get(`/runs?limit=${limit}`),
  latest: (id: string) => get(`/workflows/${enc(id)}/latest`),
  version: (id: string, version: number) => get(`/workflows/${enc(id)}/versions/${version}`),
  versions: (id: string) => get(`/workflows/${enc(id)}/versions`),
  summary: (id: string) => get(`/workflows/${enc(id)}`),
  save: (id: string, workflow: Workflow, baseVersion: number) =>
    post(`/workflows/${enc(id)}/versions`, {
      workflow: draftOf(workflow),
      base_version: baseVersion,
    }),
  check: (workflow: Workflow) => post("/check", { workflow: draftOf(workflow) }),
  renameNode: (workflow: Workflow, node: string, title: string) =>
    post("/rename-node", { workflow: draftOf(workflow), node, title }),
  library: () => get("/catalog/library"),
  roles: () => get("/catalog/roles"),
  skills: () => get("/catalog/skills"),
  tools: () => get("/catalog/tools"),
  parseCode: (code: string) => post("/library/code/parse", { code }),
  saveCode: (id: string, name: string, description: string, code: string) =>
    post("/library/code", { id, name, description, code }),
  startRun: (id: string, version: number, inputs: Readonly<Record<string, JsonValue>>) =>
    post(`/workflows/${enc(id)}/runs`, { version, inputs }),
  listRuns: (id: string) => get(`/workflows/${enc(id)}/runs?limit=50`),
  run: (runId: string) => get(`/runs/${enc(runId)}`),
  runFiles: (runId: string) => get(`/runs/${enc(runId)}/files`),
  cancelRun: (runId: string) => post(`/runs/${enc(runId)}/cancel`, {}),
  resumeRun: (runId: string) => post(`/runs/${enc(runId)}/resume`, {}),
  rerun: (runId: string, nodeId: string) =>
    post(`/runs/${enc(runId)}/nodes/${enc(nodeId)}/rerun`, {}),
  runRequests: (runId: string) => get(`/runs/${enc(runId)}/human/requests`),
  pendingRequests: () => get("/human/requests"),
  reply: (requestId: string, values: Readonly<Record<string, JsonValue>>) =>
    post(`/human/requests/${enc(requestId)}/reply`, { values }),
  reject: (requestId: string) => post(`/human/requests/${enc(requestId)}/reject`, {}),
  codeVersion: (id: string, version: number) => get(`/library/code/${enc(id)}/versions/${version}`),
};

function call<T>(spec: CallSpec, schema: z.ZodType<T>): Promise<T> {
  const init = spec.method === "GET" ? undefined : { method: spec.method, body: spec.body };
  return request(`${WORKFLOW_PATH}${spec.path}`, schema, init);
}

function callEmpty(spec: CallSpec): Promise<void> {
  return requestEmpty(`${WORKFLOW_PATH}${spec.path}`, {
    method: spec.method,
    body: spec.body,
  });
}

export const api = {
  listWorkflows: (): Promise<WorkflowSummary[]> =>
    call(calls.listWorkflows(), z.array(summarySchema)),
  createWorkflow: (id: string, name: string, workflow?: Workflow): Promise<WorkflowSummary> =>
    call(calls.createWorkflow(id, name, workflow), summarySchema),
  renameWorkflow: (id: string, name: string): Promise<WorkflowSummary> =>
    call(calls.renameWorkflow(id, name), summarySchema),
  deleteWorkflow: (id: string): Promise<void> => callEmpty(calls.deleteWorkflow(id)),
  listAllRuns: (limit: number): Promise<RunRecord[]> =>
    call(calls.listAllRuns(limit), z.array(runRecordSchema)),
  latest: (id: string) => call(calls.latest(id), versionRecordSchema),
  version: (id: string, version: number) => call(calls.version(id, version), versionRecordSchema),
  portedFrom: async (workflow: Workflow): Promise<PortedWorkflow> => {
    const checked = await call(calls.check(workflow), checkResultSchema);
    return withPorts(workflow, checked.derived);
  },
  portedVersion: async (id: string, version: number | null): Promise<PortedWorkflow> => {
    const record =
      version === null
        ? await call(calls.latest(id), versionRecordSchema)
        : await call(calls.version(id, version), versionRecordSchema);
    const checked = await call(calls.check(record.workflow), checkResultSchema);
    return withPorts(record.workflow, checked.derived);
  },
  versions: (id: string): Promise<VersionSummary[]> => call(calls.versions(id), versionList),
  summary: (id: string): Promise<WorkflowSummary> => call(calls.summary(id), summarySchema),
  save: (id: string, workflow: Workflow, baseVersion: number): Promise<SaveResponse> =>
    call(calls.save(id, workflow, baseVersion), saveResponseSchema),
  check: (workflow: Workflow): Promise<CheckResult> =>
    call(calls.check(workflow), checkResultSchema),
  renameNode: (workflow: Workflow, node: string, title: string): Promise<Workflow> =>
    call(calls.renameNode(workflow, node, title), renamedSchema).then((found) => found.workflow),
  library: (): Promise<LibraryItem[]> => call(calls.library(), z.array(libraryItemSchema)),
  roles: (): Promise<Role[]> => call(calls.roles(), z.array(roleSchema)),
  skills: (): Promise<Skill[]> => call(calls.skills(), z.array(skillSchema)),
  tools: (): Promise<Tool[]> => call(calls.tools(), z.array(toolSchema)),
  parseCode: (code: string): Promise<CodeParse> => call(calls.parseCode(code), codeParseSchema),
  saveCode: (id: string, name: string, description: string, code: string): Promise<CodeItem> =>
    call(calls.saveCode(id, name, description, code), codeItemSchema),
  startRun: (id: string, version: number, inputs: Readonly<Record<string, JsonValue>>) =>
    call(calls.startRun(id, version, inputs), runRefSchema),
  listRuns: (id: string): Promise<RunRecord[]> =>
    call(calls.listRuns(id), z.array(runRecordSchema)),
  run: (runId: string): Promise<RunDetail> => call(calls.run(runId), runDetailSchema),
  runFiles: (runId: string): Promise<RunFile[]> =>
    call(calls.runFiles(runId), z.array(runFileSchema)),
  cancelRun: (runId: string): Promise<RunDetail> => call(calls.cancelRun(runId), runDetailSchema),
  resumeRun: (runId: string): Promise<RunDetail> => call(calls.resumeRun(runId), runDetailSchema),
  rerun: (runId: string, nodeId: string) => call(calls.rerun(runId, nodeId), rerunReply),
  runRequests: (runId: string): Promise<HumanRequest[]> =>
    call(calls.runRequests(runId), z.array(humanRequestSchema)),
  pendingRequests: (): Promise<HumanRequest[]> =>
    call(calls.pendingRequests(), z.array(humanRequestSchema)),
  reply: (requestId: string, values: Readonly<Record<string, JsonValue>>): Promise<HumanRequest> =>
    call(calls.reply(requestId, values), humanRequestSchema),
  reject: (requestId: string): Promise<HumanRequest> =>
    call(calls.reject(requestId), humanRequestSchema),
  codeVersion: (id: string, version: number): Promise<CodeItem> =>
    call(calls.codeVersion(id, version), codeItemSchema),
};

export function runFileUrl(runId: string, path: string): string {
  const parts = path.split("/").map(enc).join("/");
  return `${API_PREFIX}${WORKFLOW_PATH}/runs/${enc(runId)}/files/${parts}`;
}
