import type { PortedNode, PortedWorkflow } from "./ports";
import type { Port, ValueType, Wire, Workflow } from "./schema/workflow";
import { nodeSchema, workflowSchema } from "./schema/workflow";

export const TEXT_TYPE: ValueType = { kind: "text" };

export function port(name: string, type: ValueType = TEXT_TYPE): Port {
  return { name, type, default: null };
}

function withPorts(
  raw: Record<string, unknown>,
  inputs: readonly Port[],
  outputs: readonly Port[],
): PortedNode {
  return { ...nodeSchema.parse(raw), inputs: [...inputs], outputs: [...outputs] };
}

export function makeNode(raw: Record<string, unknown>): PortedNode {
  return withPorts(raw, [], []);
}

export function startNode(id: string, inputs: readonly Port[]): PortedNode {
  return withPorts({ id, type: "start", settings: { inputs } }, [], inputs);
}

export function agentNode(id: string, userPrompt: string): PortedNode {
  const names = [...new Set([...userPrompt.matchAll(/\{([A-Za-z]\w*)\}/g)].map((m) => m[1] ?? ""))];
  return withPorts(
    { id, type: "agent", settings: { role: "main", user_prompt: userPrompt } },
    names.map((name) => port(name)),
    [port(id)],
  );
}

export function functionNode(
  id: string,
  inputs: readonly Port[],
  outputs: readonly Port[],
): PortedNode {
  return withPorts(
    { id, type: "function", settings: { item: "x", settings: {} } },
    inputs,
    outputs,
  );
}

export function endNode(
  id: string,
  outputs: readonly { name: string; type: ValueType }[],
): PortedNode {
  return withPorts(
    { id, type: "end", settings: {} },
    outputs.map((o) => port(o.name, o.type)),
    [],
  );
}

export function makeWorkflow(
  nodes: readonly PortedNode[],
  wires: readonly Wire[] = [],
): PortedWorkflow {
  return { id: "demo", nodes: [...nodes], wires: [...wires] };
}

export function workflowNode(
  id: string,
  workflowId: string,
  version: number | null,
  signature: { readonly inputs: readonly Port[]; readonly outputs: readonly Port[] },
): PortedNode {
  return withPorts(
    { id, type: "workflow", settings: { workflow_id: workflowId, version } },
    signature.inputs,
    signature.outputs,
  );
}

export function signatureOf(workflow: PortedWorkflow) {
  const start = workflow.nodes.find((node) => node.type === "start");
  const end = workflow.nodes.find((node) => node.type === "end");
  return {
    inputs: start?.outputs ?? [],
    outputs: end?.inputs.map((p) => port(p.name, p.type)) ?? [],
  };
}

export function subWorkflow(id: string, inputs: readonly string[], outputs: readonly string[]) {
  const wires = inputs.flatMap((name) =>
    outputs.includes(name)
      ? [{ from_node: "start", from_port: name, to_node: "end", to_port: name }]
      : [],
  );
  const start = startNode(
    "start",
    inputs.map((name) => port(name)),
  );
  const end = endNode(
    "end",
    outputs.map((name) => ({ name, type: TEXT_TYPE })),
  );
  return { ...makeWorkflow([start, end], wires), id };
}

export function plain(workflow: PortedWorkflow): Workflow {
  return workflowSchema.parse(workflow);
}
