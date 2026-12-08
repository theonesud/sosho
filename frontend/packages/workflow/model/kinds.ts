import type { IconName } from "../../../shell/ui/primitives";
import type { JsonValue } from "./schema/json";
import type { NodeOf, NodeType } from "./schema/workflow";

export interface NodeDefaults {
  readonly role: string;
  readonly functionItem: string;
  readonly functionSettings: Readonly<Record<string, JsonValue>>;
}

export interface NodeBase {
  readonly id: string;
  readonly title: string;
  readonly fixed: Record<string, JsonValue>;
}

export type LeadKind = "ask" | "live";

export interface NodeKind<T extends NodeType> {
  readonly label: string;
  readonly icon: IconName;
  readonly unique: boolean;
  readonly open: boolean;
  readonly showsOutputs: boolean;
  readonly canRerun: boolean;
  readonly lead: { readonly status: "waiting" | "running"; readonly kind: LeadKind } | null;
  readonly make: (base: NodeBase, defaults: NodeDefaults) => NodeOf<T>;
}

type Kinds = { readonly [T in NodeType]: NodeKind<T> };

export const KINDS: Kinds = {
  start: {
    label: "Start",
    icon: "bolt",
    unique: true,
    open: false,
    showsOutputs: true,
    canRerun: false,
    lead: null,
    make: (base) => ({
      ...base,
      type: "start",
      settings: { inputs: [], method: { kind: "manual" } },
    }),
  },
  end: {
    label: "End",
    icon: "flag",
    unique: true,
    open: true,
    showsOutputs: false,
    canRerun: true,
    lead: null,
    make: (base) => ({ ...base, type: "end", settings: {} }),
  },
  agent: {
    label: "Agent",
    icon: "bot",
    unique: false,
    open: true,
    showsOutputs: true,
    canRerun: true,
    lead: { status: "running", kind: "live" },
    make: (base, defaults) => ({
      ...base,
      type: "agent",
      settings: {
        role: defaults.role,
        system_prompt: "",
        user_prompt: "",
        skills: [],
        tools: [],
        output_fields: [],
      },
    }),
  },
  function: {
    label: "Function",
    icon: "code",
    unique: false,
    open: false,
    showsOutputs: true,
    canRerun: true,
    lead: null,
    make: (base, defaults) => ({
      ...base,
      type: "function",
      settings: { item: defaults.functionItem, settings: { ...defaults.functionSettings } },
    }),
  },
  human: {
    label: "Human",
    icon: "user",
    unique: false,
    open: true,
    showsOutputs: true,
    canRerun: true,
    lead: { status: "waiting", kind: "ask" },
    make: (base) => ({
      ...base,
      type: "human",
      settings: { message: "", fields: [], allow_reject: false },
    }),
  },
  workflow: {
    label: "Workflow",
    icon: "nested",
    unique: false,
    open: false,
    showsOutputs: true,
    canRerun: true,
    lead: null,
    make: (base) => ({ ...base, type: "workflow", settings: { workflow_id: "", version: 0 } }),
  },
};

export const NODE_TYPES: readonly NodeType[] = [
  "start",
  "end",
  "agent",
  "function",
  "human",
  "workflow",
];
