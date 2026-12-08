import type { PortedWorkflow } from "./ports";
import type { Problem, Severity } from "./schema/workflow";
import { wireKey } from "./workflow-ops";

export interface Marks {
  readonly nodes: ReadonlyMap<string, readonly string[]>;
  readonly inputs: ReadonlyMap<string, readonly string[]>;
  readonly outputs: ReadonlyMap<string, readonly string[]>;
  readonly wires: ReadonlyMap<string, readonly string[]>;
  readonly workflow: readonly string[];
  readonly soft: ReadonlySet<string>;
}

export type FieldPath = readonly (string | number)[];

export function nodeMarkId(nodeId: string): string {
  return `node:${nodeId}`;
}

export function portMarkId(nodeId: string, port: string): string {
  return `${nodeId}:${port}`;
}

function push(map: Map<string, string[]>, id: string, message: string): void {
  map.set(id, [...(map.get(id) ?? []), message]);
}

function startsWith(path: FieldPath, prefix: FieldPath): boolean {
  return prefix.length <= path.length && prefix.every((part, index) => path[index] === part);
}

export function problemsOfNode(problems: readonly Problem[], nodeId: string): readonly Problem[] {
  return problems.filter((problem) => problem.node === nodeId);
}

export function problemsAt(
  problems: readonly Problem[],
  nodeId: string,
  field: FieldPath,
  severity?: Severity,
): readonly Problem[] {
  return problemsOfNode(problems, nodeId).filter(
    (problem) =>
      (severity === undefined || problem.severity === severity) &&
      problem.field !== null &&
      startsWith(problem.field, field),
  );
}

function listIndex(problem: Problem, list: "nodes" | "wires"): number | null {
  const [head, index] = problem.field ?? [];
  return head === list && typeof index === "number" ? index : null;
}

export function marksOf(problems: readonly Problem[], workflow: PortedWorkflow): Marks {
  const nodes = new Map<string, string[]>();
  const inputs = new Map<string, string[]>();
  const outputs = new Map<string, string[]>();
  const wires = new Map<string, string[]>();
  const general: string[] = [];
  const hard = new Set<string>();
  const seen = new Set<string>();
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  for (const problem of problems) {
    const node = problem.node === null ? undefined : byId.get(problem.node);
    const port = problem.port;
    const key =
      node && port !== null && node.inputs.some((p) => p.name === port)
        ? portMarkId(node.id, port)
        : node
          ? nodeMarkId(node.id)
          : null;
    if (key !== null) {
      seen.add(key);
      if (problem.severity === "error") hard.add(key);
    }
    if (problem.wire !== null) {
      push(wires, wireKey(problem.wire), problem.message);
    } else if (node && port !== null && node.inputs.some((p) => p.name === port)) {
      push(inputs, portMarkId(node.id, port), problem.message);
    } else if (node && port !== null && node.outputs.some((p) => p.name === port)) {
      push(outputs, portMarkId(node.id, port), problem.message);
    } else if (node) {
      push(nodes, node.id, port === null ? problem.message : `${port}: ${problem.message}`);
    } else {
      const nodeAt = listIndex(problem, "nodes");
      const wireAt = listIndex(problem, "wires");
      const target = nodeAt === null ? undefined : workflow.nodes[nodeAt];
      const wire = wireAt === null ? undefined : workflow.wires[wireAt];
      if (target) push(nodes, target.id, problem.message);
      else if (wire) push(wires, wireKey(wire), problem.message);
      else general.push(problem.message);
    }
  }
  const soft = new Set([...seen].filter((key) => !hard.has(key)));
  return { nodes, inputs, outputs, wires, workflow: general, soft };
}

export interface FieldProblem {
  readonly severity: Severity;
  readonly message: string;
}

export function fieldProblem(
  problems: readonly Problem[],
  nodeId: string,
  field: FieldPath,
): FieldProblem | null {
  const found = problemsAt(problems, nodeId, field);
  const first = found.find((item) => item.severity === "error") ?? found[0];
  return first ? { severity: first.severity, message: first.message } : null;
}
