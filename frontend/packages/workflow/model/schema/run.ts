import { z } from "zod";
import { type JsonValue, jsonValue } from "./json";
import { valueTypeSchema } from "./workflow";

const values = z.record(z.string(), jsonValue).default({});

export const runStatusSchema = z.enum(["running", "done", "failed", "stopped", "cancelled"]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const eventStatusSchema = z.enum([
  "waiting",
  "running",
  "done",
  "failed",
  "not_run",
  "stopped",
  "cancelled",
]);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const usageSchema = z.object({
  input_tokens: z.number().default(0),
  output_tokens: z.number().default(0),
  total_tokens: z.number().default(0),
  cost: z.number().nullable().default(null),
});
export type Usage = z.infer<typeof usageSchema>;

export const nodeRunSchema = z.object({
  id: z.string(),
  run_id: z.string(),
  node_id: z.string(),
  attempt: z.number(),
  status: eventStatusSchema,
  inputs: values,
  outputs: values,
  error: z.string().nullable().default(null),
  usage: usageSchema.nullable().default(null),
  sub_run_id: z.string().nullable().default(null),
  started_at: z.string(),
  finished_at: z.string(),
});
export type NodeRun = z.infer<typeof nodeRunSchema>;

export const runRecordSchema = z.object({
  id: z.string(),
  workflow_id: z.string(),
  version: z.number(),
  status: runStatusSchema,
  inputs: values,
  outputs: values,
  error: z.string().nullable().default(null),
  failed_node: z.string().nullable().default(null),
  parent_run_id: z.string().nullable().default(null),
  parent_node_id: z.string().nullable().default(null),
  started_at: z.string(),
  finished_at: z.string().nullable().default(null),
});
export type RunRecord = z.infer<typeof runRecordSchema>;

export const runDetailSchema = z.object({
  run: runRecordSchema,
  node_runs: z.array(nodeRunSchema),
  history: z.array(nodeRunSchema).default([]),
  dbos_status: z.string().nullable().default(null),
});
export type RunDetail = z.infer<typeof runDetailSchema>;

export const runRefSchema = z.object({
  run_id: z.string(),
  workflow_id: z.string(),
  version: z.number(),
});

export const eventSchema = z.object({
  seq: z.number(),
  run_id: z.string(),
  node_id: z.string().nullable().default(null),
  attempt: z.number().nullable().default(null),
  kind: z.enum(["run_status", "node_status", "agent_step", "agent_text"]),
  status: eventStatusSchema,
  outputs: values,
  error: z.string().nullable().default(null),
  sub_run_id: z.string().nullable().default(null),
  started_at: z.string().nullable().default(null),
  finished_at: z.string().nullable().default(null),
});
export type RunEvent = z.infer<typeof eventSchema>;

export const requestFieldSchema = z.object({
  name: z.string(),
  type: valueTypeSchema,
  value: jsonValue.nullable().default(null),
});
export type RequestField = z.infer<typeof requestFieldSchema>;

export const humanRequestSchema = z.object({
  id: z.string(),
  workflow_id: z.string(),
  run_id: z.string(),
  node_id: z.string(),
  attempt: z.number(),
  message: z.string(),
  fields: z.array(requestFieldSchema).default([]),
  allow_reject: z.boolean().default(false),
  status: z.enum(["pending", "replied", "rejected", "cancelled"]),
  created_at: z.string(),
});
export type HumanRequest = z.infer<typeof humanRequestSchema>;

export const rerunStartedSchema = z.object({
  node_run_id: z.string(),
  attempt: z.number(),
  status: z.literal("running"),
});

export type { JsonValue };
