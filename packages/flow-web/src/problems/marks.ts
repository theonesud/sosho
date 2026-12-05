import type { Problem, Workflow } from "../api/schema";
import { wireKey } from "../state/workflow-ops";

export interface Marks {
  readonly nodes: ReadonlyMap<string, readonly string[]>;
  readonly inputs: ReadonlyMap<string, readonly string[]>;
  readonly outputs: ReadonlyMap<string, readonly string[]>;
  readonly wires: ReadonlyMap<string, readonly string[]>;
  readonly workflow: readonly string[];
}

const PARSE_LOCATION = /^(nodes|wires)\.(\d+)\.([\s\S]*)$/;

export function portMarkId(nodeId: string, port: string): string {
  return `${nodeId}:${port}`;
}

function push(map: Map<string, string[]>, id: string, message: string): void {
  map.set(id, [...(map.get(id) ?? []), message]);
}

function parseLocation(message: string): { list: string; index: number; text: string } | null {
  const found = PARSE_LOCATION.exec(message);
  if (!found) return null;
  return { list: found[1] ?? "", index: Number(found[2]), text: found[3] ?? "" };
}

export function marksOf(problems: readonly Problem[], workflow: Workflow): Marks {
  const nodes = new Map<string, string[]>();
  const inputs = new Map<string, string[]>();
  const outputs = new Map<string, string[]>();
  const wires = new Map<string, string[]>();
  const general: string[] = [];
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  for (const problem of problems) {
    const node = problem.node === null ? undefined : byId.get(problem.node);
    const port = problem.port;
    if (problem.wire !== null) {
      push(wires, wireKey(problem.wire), problem.message);
    } else if (node && port !== null && node.inputs.some((p) => p.name === port)) {
      push(inputs, portMarkId(node.id, port), problem.message);
    } else if (node && port !== null && node.outputs.some((p) => p.name === port)) {
      push(outputs, portMarkId(node.id, port), problem.message);
    } else if (node) {
      push(nodes, node.id, port === null ? problem.message : `${port}: ${problem.message}`);
    } else {
      const located = parseLocation(problem.message);
      const target = located?.list === "nodes" ? workflow.nodes[located.index] : undefined;
      const wire = located?.list === "wires" ? workflow.wires[located.index] : undefined;
      if (located && target) push(nodes, target.id, located.text);
      else if (located && wire) push(wires, wireKey(wire), located.text);
      else general.push(problem.message);
    }
  }
  return { nodes, inputs, outputs, wires, workflow: general };
}

export function withoutNodeProblems(
  problems: readonly Problem[],
  nodeId: string,
): readonly Problem[] {
  return problems.filter(
    (problem) =>
      problem.node !== nodeId &&
      problem.wire?.from_node !== nodeId &&
      problem.wire?.to_node !== nodeId,
  );
}
