import { z } from "zod";
import { type JsonValue, jsonValue } from "./json";

export interface NamedType {
  readonly name: string;
  readonly type: ValueType;
}

export type ValueType =
  | { readonly kind: "text" }
  | { readonly kind: "number" }
  | { readonly kind: "yes_no" }
  | { readonly kind: "choice"; readonly options: readonly string[] }
  | { readonly kind: "list"; readonly item: ValueType }
  | { readonly kind: "object"; readonly fields: readonly NamedType[] };

export const valueTypeSchema: z.ZodType<ValueType> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text") }),
    z.object({ kind: z.literal("number") }),
    z.object({ kind: z.literal("yes_no") }),
    z.object({ kind: z.literal("choice"), options: z.array(z.string()) }),
    z.object({ kind: z.literal("list"), item: valueTypeSchema }),
    z.object({ kind: z.literal("object"), fields: z.array(namedTypeSchema) }),
  ]),
);

export const namedTypeSchema: z.ZodType<NamedType> = z.lazy(() =>
  z.object({ name: z.string(), type: valueTypeSchema }),
);

export const portSchema = z.object({
  name: z.string(),
  type: valueTypeSchema,
  default: jsonValue.nullable().default(null),
});
export type Port = z.infer<typeof portSchema>;

const fixedSchema = z.record(z.string(), jsonValue).default({});

const nodeBase = {
  id: z.string(),
  title: z.string().default(""),
  fixed: fixedSchema,
};

export const startMethodSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("manual") }),
  z.object({ kind: z.literal("webhook"), path: z.string().default("") }),
  z.object({
    kind: z.literal("schedule"),
    every: z.enum(["hour", "day", "weekday", "week", "cron"]).default("day"),
    at: z.string().default("09:00"),
    minute: z.number().default(0),
    weekday: z.number().default(1),
    cron: z.string().default(""),
    timezone: z.string().default("UTC"),
  }),
]);
export type StartMethod = z.infer<typeof startMethodSchema>;

export const humanFieldSchema = z.object({
  name: z.string(),
  type: valueTypeSchema,
  prefill: z.string().nullable().default(null),
});
export type HumanField = z.infer<typeof humanFieldSchema>;

export const nodeSchema = z.discriminatedUnion("type", [
  z.object({
    ...nodeBase,
    type: z.literal("start"),
    settings: z.object({
      inputs: z.array(portSchema).default([]),
      method: startMethodSchema.default({ kind: "manual" }),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("end"),
    settings: z.object({}),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("agent"),
    settings: z.object({
      role: z.string(),
      system_prompt: z.string().default(""),
      user_prompt: z.string().default(""),
      skills: z.array(z.string()).default([]),
      tools: z.array(z.string()).default([]),
      output_fields: z.array(namedTypeSchema).default([]),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("function"),
    settings: z.object({ item: z.string(), settings: z.record(z.string(), jsonValue).default({}) }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("human"),
    settings: z.object({
      message: z.string().default(""),
      fields: z.array(humanFieldSchema).default([]),
      allow_reject: z.boolean().default(false),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("workflow"),
    settings: z.object({ workflow_id: z.string(), version: z.number() }),
  }),
]);
export type WorkflowNode = z.infer<typeof nodeSchema>;
export type NodeType = WorkflowNode["type"];
export type NodeOf<T extends NodeType> = Extract<WorkflowNode, { type: T }>;

export const wireSchema = z.object({
  from_node: z.string(),
  from_port: z.string(),
  to_node: z.string(),
  to_port: z.string(),
});
export type Wire = z.infer<typeof wireSchema>;

export const workflowSchema = z.object({
  schema: z.number().optional(),
  id: z.string(),
  nodes: z.array(nodeSchema).default([]),
  wires: z.array(wireSchema).default([]),
});
export type Workflow = z.infer<typeof workflowSchema>;

export const problemSchema = z.object({
  code: z.string(),
  message: z.string(),
  node: z.string().nullable().default(null),
  port: z.string().nullable().default(null),
  wire: wireSchema.nullable().default(null),
  field: z
    .array(z.union([z.string(), z.number()]))
    .nullable()
    .default(null),
  severity: z.enum(["error", "missing"]).default("error"),
});
export type Problem = z.infer<typeof problemSchema>;
export type Severity = Problem["severity"];

export const derivedSchema = z.object({
  inputs: z.array(portSchema),
  outputs: z.array(portSchema),
});
export type DerivedPorts = z.infer<typeof derivedSchema>;

export const updateSchema = z.object({
  workflow_id: z.string(),
  version: z.number(),
  latest_version: z.number().nullable(),
  update_available: z.boolean(),
});
export type NodeUpdate = z.infer<typeof updateSchema>;

export const valueSourceSchema = z.enum(["wired", "typed", "default", "missing"]);
export type ValueSource = z.infer<typeof valueSourceSchema>;

export const checkResultSchema = z.object({
  problems: z.array(problemSchema).default([]),
  derived: z.record(z.string(), derivedSchema).default({}),
  updates: z.record(z.string(), updateSchema).default({}),
  sources: z.record(z.string(), z.record(z.string(), valueSourceSchema)).default({}),
});
export type CheckResult = z.infer<typeof checkResultSchema>;

export const saveResponseSchema = z.object({
  workflow_id: z.string(),
  version: z.number(),
  created_at: z.string(),
  updates: z.record(z.string(), updateSchema).default({}),
});
export type SaveResponse = z.infer<typeof saveResponseSchema>;

export const summarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  created_at: z.string(),
  latest_version: z.number().nullable(),
});
export type WorkflowSummary = z.infer<typeof summarySchema>;

export const versionRecordSchema = z.object({
  workflow_id: z.string(),
  version: z.number(),
  workflow: workflowSchema,
  created_at: z.string(),
});

export const libraryItemSchema = z.object({
  id: z.string(),
  description: z.string(),
  settings_schema: z.record(z.string(), jsonValue),
  example_settings: z.record(z.string(), jsonValue),
  example_inputs: z.array(portSchema),
  example_outputs: z.array(portSchema),
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

export const roleSchema = z.object({
  name: z.string(),
  description: z.string(),
  backend: z.string(),
  context_window: z.number().nullable(),
  reasoning: z.boolean(),
  concurrency: z.number(),
  direct: z.boolean(),
});
export type Role = z.infer<typeof roleSchema>;

export const skillSchema = z.object({ name: z.string(), description: z.string() });
export const promptSchema = z.object({ name: z.string(), text: z.string() });
export const toolSchema = z.object({ name: z.string(), description: z.string() });
export type Skill = z.infer<typeof skillSchema>;
export type Prompt = z.infer<typeof promptSchema>;
export type Tool = z.infer<typeof toolSchema>;

export const codeParseSchema = z.object({
  function: z.string().nullable(),
  inputs: z.array(portSchema),
  outputs: z.array(portSchema),
  object_result: z.boolean(),
  problems: z.array(z.string()),
});
export type CodeParse = z.infer<typeof codeParseSchema>;

export const codeItemSchema = z.object({
  id: z.string(),
  item: z.string(),
  version: z.number(),
  name: z.string(),
  description: z.string(),
  code: z.string(),
  created_at: z.string(),
  inputs: z.array(portSchema),
  outputs: z.array(portSchema),
});
export type CodeItem = z.infer<typeof codeItemSchema>;

export { errorEnvelopeSchema } from "../../../../shell/api/http";

export type { JsonValue };
