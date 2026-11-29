import { z } from "zod";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), jsonRecord]),
);
const jsonRecord: z.ZodType<JsonObject> = z.lazy(() => z.record(z.string(), jsonValue));
export const jsonObject = jsonRecord;

export const NODE_KINDS = [
  "trigger",
  "llm",
  "agent",
  "skill",
  "tool",
  "router",
  "map",
  "join",
  "human",
  "subworkflow",
  "wait",
] as const;
export const nodeKind = z.enum(NODE_KINDS);
export type NodeKind = z.infer<typeof nodeKind>;

export const runStatuses = [
  "pending",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export const runStatus = z.enum(runStatuses);
export type RunStatus = z.infer<typeof runStatus>;

export const queueName = z.enum(["cloud-io", "host-browser", "host"]);
export type QueueName = z.infer<typeof queueName>;
export const humanAction = z.enum(["approve", "reject", "input", "edit"]);
export type HumanAction = z.infer<typeof humanAction>;
export const thinkingLevel = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type ThinkingLevel = z.infer<typeof thinkingLevel>;
export const triggerMode = z.enum(["manual", "cron", "webhook", "workflow_finished"]);
export type TriggerMode = z.infer<typeof triggerMode>;
export const onStatus = z.enum(["succeeded", "failed", "any"]);
export type OnStatus = z.infer<typeof onStatus>;

const text = z.string();
const optText = z.string().nullable().optional();
const num = z.number();

export const retryPolicy = z.strictObject({
  max_attempts: num.optional(),
  interval_seconds: num.optional(),
  backoff_rate: num.optional(),
});
export type RetryPolicy = z.infer<typeof retryPolicy>;

const nodeBase = {
  id: text,
  name: optText,
  queue: queueName.nullable().optional(),
  retry: retryPolicy.optional(),
  timeout_seconds: num.nullable().optional(),
  continue_on_error: z.boolean().optional(),
};

export const conditionOp = z.enum([
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "contains",
  "truthy",
  "exists",
]);
export type ConditionOp = z.infer<typeof conditionOp>;

export const condition = z.strictObject({
  path: text,
  op: conditionOp.optional(),
  value: jsonValue.optional(),
});
export type Condition = z.infer<typeof condition>;

export const branch = z.strictObject({ name: text, when: condition });
export type Branch = z.infer<typeof branch>;

const triggerBase = { ...nodeBase, kind: z.literal("trigger") };
const manualTrigger = z.strictObject({ ...triggerBase, mode: z.literal("manual").optional() });
const webhookTrigger = z.strictObject({ ...triggerBase, mode: z.literal("webhook") });
const cronTrigger = z.strictObject({
  ...triggerBase,
  mode: z.literal("cron"),
  cron: text,
  cron_timezone: optText,
});
const finishedTrigger = z.strictObject({
  ...triggerBase,
  mode: z.literal("workflow_finished"),
  source_workflow_id: text,
  on_status: onStatus.optional(),
});
const triggerNode = z.discriminatedUnion("mode", [
  manualTrigger,
  webhookTrigger,
  cronTrigger,
  finishedTrigger,
]);
const llmNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("llm"),
  role: text,
  prompt: text,
  system: optText,
  temperature: num.nullable().optional(),
  max_tokens: num.nullable().optional(),
  json_output: z.boolean().optional(),
  thinking: thinkingLevel.nullable().optional(),
});
const agentNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("agent"),
  role: text,
  prompt: text,
  instructions: optText,
  skills: z.array(text).readonly().optional(),
  max_turns: num.optional(),
  thinking: thinkingLevel.nullable().optional(),
});
const skillNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("skill"),
  skill: text,
  task: text,
  role: text,
  max_turns: num.optional(),
  thinking: thinkingLevel.nullable().optional(),
});
const toolNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("tool"),
  tool: text,
  args: jsonObject.optional(),
});
const routerNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("router"),
  branches: z.array(branch).readonly(),
  default: optText,
});
const mapNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("map"),
  items: text,
  workflow_id: text,
  version: num.optional(),
  max_items: num.optional(),
});
const joinNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("join"),
  require_all: z.boolean().optional(),
});
const humanNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("human"),
  prompt: text,
  actions: z.array(humanAction).readonly().optional(),
  wait_seconds: num.optional(),
  default_action: humanAction.optional(),
  default_value: jsonValue.optional(),
  show: optText,
});
const subworkflowNode = z.strictObject({
  ...nodeBase,
  kind: z.literal("subworkflow"),
  workflow_id: text,
  version: num.optional(),
  input: jsonObject.optional(),
});
const waitNode = z.strictObject({ ...nodeBase, kind: z.literal("wait"), seconds: num.optional() });

export const node = z
  .discriminatedUnion("kind", [
    triggerNode,
    llmNode,
    agentNode,
    skillNode,
    toolNode,
    routerNode,
    mapNode,
    joinNode,
    humanNode,
    subworkflowNode,
    waitNode,
  ])
  .readonly();
export type Node = z.infer<typeof node>;
export type TriggerNode = Extract<Node, { readonly kind: "trigger" }>;

export const edge = z.strictObject({
  source: text,
  target: text,
  when: optText,
  loop: z.boolean().optional(),
  max_iterations: num.nullable().optional(),
  on_limit: z.enum(["exit", "fail"]).optional(),
});
export type Edge = z.infer<typeof edge>;

export const policy = z.strictObject({
  allowed_kinds: z.array(nodeKind).readonly().nullable().optional(),
  allowed_tools: z.array(text).readonly().nullable().optional(),
  allowed_skills: z.array(text).readonly().nullable().optional(),
  max_steps: num.optional(),
  max_run_seconds: num.optional(),
  max_llm_calls: num.optional(),
  max_depth: num.optional(),
});
export type Policy = z.infer<typeof policy>;

const draftShape = {
  name: text,
  description: optText,
  nodes: z.array(node).readonly(),
  edges: z.array(edge).readonly().optional(),
  entry: text,
  policy: policy.optional(),
};
export const workflowDraft = z.strictObject(draftShape);
export type WorkflowDraft = z.infer<typeof workflowDraft>;
export const workflow = z.strictObject({ ...draftShape, id: text, version: num });
export type Workflow = z.infer<typeof workflow>;

export const triggerSchedule = z.strictObject({
  node_id: text,
  name: text,
  cron: text,
  timezone: text.nullable(),
  next_fire: text.nullable(),
});
export type TriggerSchedule = z.infer<typeof triggerSchedule>;
export const triggerWebhook = z.strictObject({ node_id: text, url: text, token: text });
export type TriggerWebhook = z.infer<typeof triggerWebhook>;
export const triggerFollower = z.strictObject({
  node_id: text,
  source_workflow_id: text,
  on_status: onStatus,
});
export type TriggerFollower = z.infer<typeof triggerFollower>;
export const triggerInfo = z.strictObject({
  version: num.nullable(),
  schedules: z.array(triggerSchedule).readonly(),
  webhooks: z.array(triggerWebhook).readonly(),
  followers: z.array(triggerFollower).readonly(),
});
export type TriggerInfo = z.infer<typeof triggerInfo>;

export const scheduleInfo = z.strictObject({
  name: text,
  schedule: text,
  status: text,
  context: jsonObject,
});
export const workerHealth = z.strictObject({
  alive: z.boolean(),
  version: text.nullable(),
  version_mismatch: z.boolean(),
});
export const health = z.strictObject({ status: text, app_version: text, worker: workerHealth });

export const workflowSummary = z.strictObject({
  id: text,
  name: text,
  description: text.nullable(),
  latest_version: num.nullable(),
  created_at: text,
});
export type WorkflowSummary = z.infer<typeof workflowSummary>;
export const versionSummary = z.strictObject({ version: num, name: text, created_at: text });
export type VersionSummary = z.infer<typeof versionSummary>;

export const kindEntry = z.strictObject({
  kind: text,
  title: text,
  description: text,
  json_schema: jsonObject,
});
export type KindEntry = z.infer<typeof kindEntry>;
export const toolEntry = z.strictObject({
  name: text,
  description: text,
  side_effect: z.boolean(),
  idempotent: z.boolean(),
  json_schema: jsonObject,
});
export const roleDefaults = z.strictObject({
  temperature: num.nullable(),
  max_tokens: num.nullable(),
  timeout_seconds: num.nullable(),
});
export type RoleDefaults = z.infer<typeof roleDefaults>;

export const catalog = z.strictObject({
  kinds: z.array(kindEntry).readonly(),
  tools: z.array(toolEntry).readonly(),
  queues: z.record(z.string(), z.record(z.string(), num)),
  skills: z.array(text).readonly(),
  pi_roles: z.array(text).readonly(),
  role_defaults: z.record(z.string(), roleDefaults),
});
export type Catalog = z.infer<typeof catalog>;

export const issue = z.strictObject({
  code: text,
  message: text,
  node: text.nullable(),
  field: text.optional(),
});
export type Issue = z.infer<typeof issue>;
export const validateResponse = z.strictObject({
  valid: z.boolean(),
  issues: z.array(issue).readonly(),
});
export type ValidateResponse = z.infer<typeof validateResponse>;

export const runSummary = z.strictObject({
  run_id: text,
  status: runStatus,
  dbos_status: text,
  workflow_id: text.nullable(),
  version: num.nullable(),
  created_at: num.nullable(),
  updated_at: num.nullable(),
  app_version: text.nullable(),
  forked_from: text.nullable(),
  parent_run_id: text.nullable(),
});
export type RunSummary = z.infer<typeof runSummary>;

export const stepSummary = z.strictObject({
  step: num,
  name: text,
  child_run_id: text.nullable(),
  error: text.nullable(),
  started_at: num.nullable(),
  completed_at: num.nullable(),
  output: jsonValue,
});
export type StepSummary = z.infer<typeof stepSummary>;

export const pendingHuman = z.strictObject({
  node_id: text,
  run_id: text,
  prompt: text,
  show: text.nullable(),
  actions: z.array(humanAction).readonly(),
  wait_seconds: num,
});
export type PendingHuman = z.infer<typeof pendingHuman>;

export const nodeStatus = z.enum(["pending", "running", "done", "skipped"]);
export type NodeStatus = z.infer<typeof nodeStatus>;
export const nodeProgress = z.strictObject({ status: nodeStatus, attempt: num });
export const progressSnapshot = z.strictObject({
  status: runStatus,
  nodes: z.record(z.string(), nodeProgress),
  steps: num,
  llm_calls: num,
  waiting: z.record(z.string(), text),
});
export type ProgressSnapshot = z.infer<typeof progressSnapshot>;

export const runDetail = z.strictObject({
  summary: runSummary,
  output: jsonValue,
  error: text.nullable(),
  progress: progressSnapshot.nullable(),
  pending_human: z.array(pendingHuman).readonly(),
  steps: z.array(stepSummary).readonly(),
});
export type RunDetail = z.infer<typeof runDetail>;

export const runRef = z.strictObject({ run_id: text });
export type RunRef = z.infer<typeof runRef>;

export const inputRequest = z.strictObject({
  node_id: text,
  reply: z.strictObject({ action: humanAction, value: jsonValue.optional() }),
});
export type InputRequest = z.infer<typeof inputRequest>;
export const startRequest = z.strictObject({
  version: num.nullable().optional(),
  input: jsonObject.optional(),
  trigger_node: text.nullable().optional(),
});
export type StartRequest = z.infer<typeof startRequest>;

const eventBase = { attempt: num, seq: num };
export const runEvent = z.discriminatedUnion("type", [
  z.strictObject({
    ...eventBase,
    type: z.literal("run_started"),
    workflow_id: text,
    version: num,
  }),
  z.strictObject({ ...eventBase, type: z.literal("node_started"), node: text }),
  z.strictObject({
    ...eventBase,
    type: z.literal("node_finished"),
    node: text,
    output: jsonValue,
  }),
  z.strictObject({ ...eventBase, type: z.literal("node_failed"), node: text, error: text }),
  z.strictObject({ ...eventBase, type: z.literal("run_finished"), status: runStatus }),
]);
export type RunEvent = z.infer<typeof runEvent>;

export type Rec = { readonly [key: string]: unknown };

export function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const guard =
  <T>(schema: z.ZodType<T>) =>
  (value: unknown): value is T =>
    schema.safeParse(value).success;

export const isJsonValue = guard(jsonValue);
export const isJsonObject = guard(jsonObject);
export const isNode = guard(node);
export const isEdge = guard(edge);
export const isNodeKind = guard(nodeKind);
