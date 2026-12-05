import type { Resolver } from "./derive/derive";
import type { Port, ValueType, Workflow, WorkflowNode } from "./schema/workflow";
import { nodeSchema } from "./schema/workflow";

export const TEXT_TYPE: ValueType = { kind: "text" };

export const NO_LOOKUP: Resolver = { fn: () => null, workflow: () => null };

export function port(name: string, type: ValueType = TEXT_TYPE): Port {
  return { name, type, required: true, default: null };
}

export function makeNode(raw: Record<string, unknown>): WorkflowNode {
  return nodeSchema.parse(raw);
}

export function startNode(id: string, inputs: readonly Port[]): WorkflowNode {
  return makeNode({ id, type: "start", settings: { inputs } });
}

export function agentNode(id: string, userPrompt: string): WorkflowNode {
  return makeNode({ id, type: "agent", settings: { role: "main", user_prompt: userPrompt } });
}

export function endNode(
  id: string,
  outputs: readonly { name: string; type: ValueType }[],
): WorkflowNode {
  return makeNode({ id, type: "end", settings: { outputs } });
}

export function makeWorkflow(
  nodes: readonly WorkflowNode[],
  wires: Workflow["wires"] = [],
): Workflow {
  return { id: "demo", nodes: [...nodes], wires: [...wires] };
}

export function workflowNode(
  id: string,
  workflowId: string,
  version: number,
  signature: { readonly inputs: readonly Port[]; readonly outputs: readonly Port[] },
): WorkflowNode {
  return {
    ...makeNode({ id, type: "workflow", settings: { workflow_id: workflowId, version } }),
    inputs: [...signature.inputs],
    outputs: [...signature.outputs],
  };
}

export function subWorkflow(id: string, inputs: readonly string[], outputs: readonly string[]) {
  const start = {
    ...startNode(
      "start",
      inputs.map((name) => port(name)),
    ),
    outputs: inputs.map((name) => port(name)),
  };
  const end = {
    ...endNode(
      "end",
      outputs.map((name) => ({ name, type: TEXT_TYPE })),
    ),
    inputs: outputs.map((name) => port(name)),
  };
  const wires = inputs.flatMap((name) =>
    outputs.includes(name)
      ? [{ from_node: "start", from_port: name, to_node: "end", to_port: name }]
      : [],
  );
  return { ...makeWorkflow([start, end], wires), id };
}
