import type { FlowNode, Port, ValueType, Workflow } from "./api/schema";
import { nodeSchema } from "./api/schema";
import type { Resolver } from "./derive/derive";

export const TEXT_TYPE: ValueType = { kind: "text" };

export const NO_LOOKUP: Resolver = { fn: () => null, workflow: () => null };

export function port(name: string, type: ValueType = TEXT_TYPE): Port {
  return { name, type, required: true, default: null };
}

export function makeNode(raw: Record<string, unknown>): FlowNode {
  return nodeSchema.parse(raw);
}

export function startNode(id: string, inputs: readonly Port[]): FlowNode {
  return makeNode({ id, type: "start", settings: { inputs } });
}

export function agentNode(id: string, userPrompt: string): FlowNode {
  return makeNode({ id, type: "agent", settings: { role: "main", user_prompt: userPrompt } });
}

export function endNode(
  id: string,
  outputs: readonly { name: string; type: ValueType }[],
): FlowNode {
  return makeNode({ id, type: "end", settings: { outputs } });
}

export function flow(nodes: readonly FlowNode[], wires: Workflow["wires"] = []): Workflow {
  return { id: "demo", nodes: [...nodes], wires: [...wires] };
}
