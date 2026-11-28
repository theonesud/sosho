export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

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
export type NodeKind = (typeof NODE_KINDS)[number];

export const runStatuses = [
  "pending",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type RunStatus = (typeof runStatuses)[number];

export type QueueName = "cloud-io" | "host-browser" | "host";
export type HumanAction = "approve" | "reject" | "input" | "edit";
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface RetryPolicy {
  readonly max_attempts?: number;
  readonly interval_seconds?: number;
  readonly backoff_rate?: number;
}

interface NodeBase {
  readonly id: string;
  readonly name?: string | null;
  readonly queue?: QueueName | null;
  readonly retry?: RetryPolicy;
  readonly timeout_seconds?: number | null;
  readonly continue_on_error?: boolean;
}

export interface TriggerNode extends NodeBase {
  readonly kind: "trigger";
  readonly mode?: "manual" | "cron" | "webhook" | "workflow_finished";
  readonly cron?: string | null;
  readonly cron_timezone?: string | null;
  readonly source_workflow_id?: string | null;
  readonly on_status?: "succeeded" | "failed" | "any";
}

export interface LlmNode extends NodeBase {
  readonly kind: "llm";
  readonly role: string;
  readonly prompt: string;
  readonly system?: string | null;
  readonly temperature?: number | null;
  readonly max_tokens?: number | null;
  readonly json_output?: boolean;
  readonly thinking?: ThinkingLevel | null;
}

export interface AgentNode extends NodeBase {
  readonly kind: "agent";
  readonly role: string;
  readonly prompt: string;
  readonly instructions?: string | null;
  readonly skills?: readonly string[];
  readonly max_turns?: number;
  readonly thinking?: ThinkingLevel | null;
}

export interface SkillNode extends NodeBase {
  readonly kind: "skill";
  readonly skill: string;
  readonly task: string;
  readonly role: string;
  readonly max_turns?: number;
  readonly thinking?: ThinkingLevel | null;
}

export interface ToolNode extends NodeBase {
  readonly kind: "tool";
  readonly tool: string;
  readonly args?: JsonObject;
}

export type ConditionOp =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "contains"
  | "truthy"
  | "exists";

export interface Condition {
  readonly path: string;
  readonly op?: ConditionOp;
  readonly value?: JsonValue;
}

export interface Branch {
  readonly name: string;
  readonly when: Condition;
}

export interface RouterNode extends NodeBase {
  readonly kind: "router";
  readonly branches: readonly Branch[];
  readonly default?: string | null;
}

export interface MapNode extends NodeBase {
  readonly kind: "map";
  readonly items: string;
  readonly workflow_id: string;
  readonly version: number;
  readonly max_items?: number;
}

export interface JoinNode extends NodeBase {
  readonly kind: "join";
  readonly require_all?: boolean;
}

export interface HumanNode extends NodeBase {
  readonly kind: "human";
  readonly prompt: string;
  readonly actions?: readonly HumanAction[];
  readonly wait_seconds?: number;
  readonly default_action?: HumanAction;
  readonly default_value?: JsonValue;
  readonly show?: string | null;
}

export interface SubworkflowNode extends NodeBase {
  readonly kind: "subworkflow";
  readonly workflow_id: string;
  readonly version: number;
  readonly input?: JsonObject;
}

export interface WaitNode extends NodeBase {
  readonly kind: "wait";
  readonly seconds: number;
}

export type Node =
  | TriggerNode
  | LlmNode
  | AgentNode
  | SkillNode
  | ToolNode
  | RouterNode
  | MapNode
  | JoinNode
  | HumanNode
  | SubworkflowNode
  | WaitNode;

export interface Edge {
  readonly source: string;
  readonly target: string;
  readonly when?: string | null;
  readonly loop?: boolean;
  readonly max_iterations?: number | null;
  readonly on_limit?: "exit" | "fail";
}

export interface Policy {
  readonly allowed_kinds?: readonly NodeKind[] | null;
  readonly allowed_tools?: readonly string[] | null;
  readonly allowed_skills?: readonly string[] | null;
  readonly max_steps?: number;
  readonly max_run_seconds?: number;
  readonly max_llm_calls?: number;
  readonly max_depth?: number;
}

export interface WorkflowDraft {
  readonly name: string;
  readonly description?: string | null;
  readonly nodes: readonly Node[];
  readonly edges?: readonly Edge[];
  readonly entry: string;
  readonly policy?: Policy;
}

export interface Workflow extends WorkflowDraft {
  readonly id: string;
  readonly version: number;
}

export interface TriggerSchedule {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string | null;
  readonly next_fire: string | null;
}

export interface TriggerWebhook {
  readonly node_id: string;
  readonly url: string;
  readonly token: string;
}

export interface TriggerFollower {
  readonly source_workflow_id: string;
  readonly on_status: string;
}

export interface TriggerInfo {
  readonly version: number | null;
  readonly schedules: readonly TriggerSchedule[];
  readonly webhooks: readonly TriggerWebhook[];
  readonly followers: readonly TriggerFollower[];
}

export interface WorkflowSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly latest_version: number | null;
  readonly created_at: string;
}

export interface VersionSummary {
  readonly version: number;
  readonly name: string;
  readonly created_at: string;
}

export interface KindEntry {
  readonly kind: string;
  readonly title: string;
  readonly description: string;
  readonly json_schema: JsonObject;
}

export interface ToolEntry {
  readonly name: string;
  readonly description: string;
  readonly side_effect: boolean;
  readonly json_schema: JsonObject;
}

export interface Catalog {
  readonly kinds: readonly KindEntry[];
  readonly tools: readonly ToolEntry[];
  readonly queues: { readonly [queue: string]: { readonly [limit: string]: number } };
  readonly skills: readonly string[];
  readonly pi_roles: readonly string[];
}

export interface Issue {
  readonly code: string;
  readonly message: string;
  readonly node: string | null;
  readonly field?: string;
}

export interface ValidateResponse {
  readonly valid: boolean;
  readonly issues: readonly Issue[];
}

export interface RunSummary {
  readonly run_id: string;
  readonly status: string;
  readonly dbos_status: string;
  readonly workflow_id: string | null;
  readonly version: number | null;
  readonly created_at: number | null;
  readonly updated_at: number | null;
  readonly app_version: string | null;
  readonly forked_from: string | null;
  readonly parent_run_id: string | null;
}

export interface StepSummary {
  readonly step: number;
  readonly name: string;
  readonly child_run_id: string | null;
  readonly error: string | null;
  readonly started_at: number | null;
  readonly completed_at: number | null;
  readonly output: JsonValue;
}

export interface PendingHuman {
  readonly node_id: string;
  readonly run_id: string;
  readonly prompt: string;
  readonly show: string | null;
  readonly actions: readonly HumanAction[];
  readonly wait_seconds: number;
}

export interface RunDetail {
  readonly summary: RunSummary;
  readonly output: JsonValue;
  readonly error: string | null;
  readonly progress: JsonValue;
  readonly pending_human: readonly PendingHuman[];
  readonly steps: readonly StepSummary[];
}

export interface InputRequest {
  readonly node_id: string;
  readonly reply: { readonly action: HumanAction; readonly value?: JsonValue };
}

export interface StartRequest {
  readonly version?: number | null;
  readonly input?: JsonObject;
  readonly trigger_node?: string | null;
}

export interface RunRef {
  readonly run_id: string;
}

export interface RunStartedEvent {
  readonly seq: number;
  readonly type: "run_started";
  readonly workflow_id: string;
  readonly version: number;
}

export interface NodeStartedEvent {
  readonly seq: number;
  readonly type: "node_started";
  readonly node: string;
}

export interface NodeFinishedEvent {
  readonly seq: number;
  readonly type: "node_finished";
  readonly node: string;
  readonly output: JsonValue;
}

export interface NodeFailedEvent {
  readonly seq: number;
  readonly type: "node_failed";
  readonly node: string;
  readonly error: string;
}

export interface RunFinishedEvent {
  readonly seq: number;
  readonly type: "run_finished";
  readonly status: string;
}

export type RunEvent =
  | RunStartedEvent
  | NodeStartedEvent
  | NodeFinishedEvent
  | NodeFailedEvent
  | RunFinishedEvent;

export type Guard<T> = (value: unknown) => value is T;
type Rec = { readonly [key: string]: unknown };

export function isRecord(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const nullable =
  <T>(guard: Guard<T>): Guard<T | null> =>
  (value): value is T | null =>
    value === null || guard(value);

export function arrayOf<T>(guard: Guard<T>): Guard<readonly T[]> {
  return (value): value is readonly T[] => Array.isArray(value) && value.every(guard);
}

export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || isString(value) || isNumber(value) || isBoolean(value)) return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

export function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value) && isJsonValue(value);
}

function optional(value: Rec, key: string, guard: Guard<unknown>): boolean {
  return !(key in value) || guard(value[key]);
}

export function isNodeKind(value: unknown): value is NodeKind {
  return NODE_KINDS.some((kind) => kind === value);
}

const isOptString = (value: unknown) => value === undefined || value === null || isString(value);

const kindChecks: { readonly [K in NodeKind]: (node: Rec) => boolean } = {
  trigger: (n) => optional(n, "mode", isString) && optional(n, "cron", isOptString),
  llm: (n) => isString(n.role) && isString(n.prompt),
  agent: (n) => isString(n.role) && isString(n.prompt) && optional(n, "skills", arrayOf(isString)),
  skill: (n) => isString(n.skill) && isString(n.task) && isString(n.role),
  tool: (n) => isString(n.tool) && optional(n, "args", isJsonObject),
  router: (n) => Array.isArray(n.branches) && n.branches.every(isRecord),
  map: (n) => isString(n.items) && isString(n.workflow_id) && isNumber(n.version),
  join: (n) => optional(n, "require_all", isBoolean),
  human: (n) => isString(n.prompt) && optional(n, "actions", arrayOf(isString)),
  subworkflow: (n) => isString(n.workflow_id) && isNumber(n.version),
  wait: (n) => isNumber(n.seconds),
};

export function isNode(value: unknown): value is Node {
  if (!isRecord(value) || !isString(value.id) || !isNodeKind(value.kind)) return false;
  return optional(value, "name", isOptString) && kindChecks[value.kind](value);
}

export function isEdge(value: unknown): value is Edge {
  return (
    isRecord(value) &&
    isString(value.source) &&
    isString(value.target) &&
    optional(value, "when", isOptString) &&
    optional(value, "loop", isBoolean)
  );
}

export function isWorkflowDraft(value: unknown): value is WorkflowDraft {
  return (
    isRecord(value) &&
    isString(value.name) &&
    isString(value.entry) &&
    arrayOf(isNode)(value.nodes) &&
    optional(value, "edges", arrayOf(isEdge)) &&
    optional(value, "policy", isRecord) &&
    optional(value, "description", isOptString)
  );
}

export function isWorkflow(value: unknown): value is Workflow {
  return isWorkflowDraft(value) && isRecord(value) && isString(value.id) && isNumber(value.version);
}

const isTriggerSchedule = (value: unknown): value is TriggerSchedule =>
  isRecord(value) &&
  isString(value.name) &&
  isString(value.cron) &&
  nullable(isString)(value.timezone) &&
  nullable(isString)(value.next_fire);

export const isTriggerWebhook = (value: unknown): value is TriggerWebhook =>
  isRecord(value) && isString(value.node_id) && isString(value.url) && isString(value.token);

const isTriggerFollower = (value: unknown): value is TriggerFollower =>
  isRecord(value) && isString(value.source_workflow_id) && isString(value.on_status);

export function isTriggerInfo(value: unknown): value is TriggerInfo {
  return (
    isRecord(value) &&
    nullable(isNumber)(value.version) &&
    arrayOf(isTriggerSchedule)(value.schedules) &&
    arrayOf(isTriggerWebhook)(value.webhooks) &&
    arrayOf(isTriggerFollower)(value.followers)
  );
}

export function isIssue(value: unknown): value is Issue {
  return (
    isRecord(value) &&
    isString(value.code) &&
    isString(value.message) &&
    nullable(isString)(value.node)
  );
}

export function isValidateResponse(value: unknown): value is ValidateResponse {
  return isRecord(value) && isBoolean(value.valid) && arrayOf(isIssue)(value.issues);
}

export function isWorkflowSummary(value: unknown): value is WorkflowSummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isOptString(value.description) &&
    nullable(isNumber)(value.latest_version) &&
    isString(value.created_at)
  );
}

function isVersionSummary(value: unknown): value is VersionSummary {
  return (
    isRecord(value) && isNumber(value.version) && isString(value.name) && isString(value.created_at)
  );
}

function isKindEntry(value: unknown): value is KindEntry {
  return (
    isRecord(value) &&
    isString(value.kind) &&
    isString(value.title) &&
    isString(value.description) &&
    isJsonObject(value.json_schema)
  );
}

function isToolEntry(value: unknown): value is ToolEntry {
  return (
    isRecord(value) &&
    isString(value.name) &&
    isString(value.description) &&
    isBoolean(value.side_effect) &&
    isJsonObject(value.json_schema)
  );
}

const isQueues = (value: unknown): value is Catalog["queues"] =>
  isRecord(value) &&
  Object.values(value).every((limits) => isRecord(limits) && Object.values(limits).every(isNumber));

export function isCatalog(value: unknown): value is Catalog {
  return (
    isRecord(value) &&
    arrayOf(isKindEntry)(value.kinds) &&
    arrayOf(isToolEntry)(value.tools) &&
    isQueues(value.queues) &&
    arrayOf(isString)(value.skills) &&
    arrayOf(isString)(value.pi_roles)
  );
}

function isRunSummary(value: unknown): value is RunSummary {
  const optNumber = nullable(isNumber);
  const optText = nullable(isString);
  return (
    isRecord(value) &&
    isString(value.run_id) &&
    isString(value.status) &&
    isString(value.dbos_status) &&
    optText(value.workflow_id) &&
    optNumber(value.version) &&
    optNumber(value.created_at) &&
    optNumber(value.updated_at) &&
    optText(value.app_version) &&
    optText(value.forked_from) &&
    optText(value.parent_run_id)
  );
}

function isStepSummary(value: unknown): value is StepSummary {
  const optNumber = nullable(isNumber);
  return (
    isRecord(value) &&
    isNumber(value.step) &&
    isString(value.name) &&
    nullable(isString)(value.child_run_id) &&
    nullable(isString)(value.error) &&
    optNumber(value.started_at) &&
    optNumber(value.completed_at) &&
    isJsonValue(value.output)
  );
}

function isPendingHuman(value: unknown): value is PendingHuman {
  return (
    isRecord(value) &&
    isString(value.node_id) &&
    isString(value.run_id) &&
    isString(value.prompt) &&
    nullable(isString)(value.show) &&
    arrayOf(isString)(value.actions) &&
    isNumber(value.wait_seconds)
  );
}

export function isRunDetail(value: unknown): value is RunDetail {
  return (
    isRecord(value) &&
    isRunSummary(value.summary) &&
    isJsonValue(value.output) &&
    nullable(isString)(value.error) &&
    isJsonValue(value.progress) &&
    arrayOf(isPendingHuman)(value.pending_human) &&
    arrayOf(isStepSummary)(value.steps)
  );
}

export function isRunRef(value: unknown): value is RunRef {
  return isRecord(value) && isString(value.run_id);
}

export function isRunEvent(value: unknown): value is RunEvent {
  if (!isRecord(value) || !isNumber(value.seq)) return false;
  switch (value.type) {
    case "run_started":
      return isString(value.workflow_id) && isNumber(value.version);
    case "node_started":
      return isString(value.node);
    case "node_finished":
      return isString(value.node) && isJsonValue(value.output);
    case "node_failed":
      return isString(value.node) && isString(value.error);
    case "run_finished":
      return isString(value.status);
    default:
      return false;
  }
}

export const isWorkflowSummaryList = arrayOf(isWorkflowSummary);
export const isVersionSummaryList = arrayOf(isVersionSummary);
export const isRunSummaryList = arrayOf(isRunSummary);
