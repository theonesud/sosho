import type { HumanQuestion, Port, Wire } from "../../model/schema/workflow";
import { TEXT } from "../../model/value-type";

export interface ReviewRow {
  readonly port: Port;
  readonly wire: Wire;
}

export function reviewRows(
  nodeId: string,
  inputs: readonly Port[],
  wires: readonly Wire[],
): readonly ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const port of inputs) {
    const wire = wires.find((w) => w.to_node === nodeId && w.to_port === port.name);
    if (wire) rows.push({ port, wire });
  }
  return rows;
}

export function unwiredInputs(
  nodeId: string,
  inputs: readonly Port[],
  wires: readonly Wire[],
): readonly Port[] {
  return inputs.filter(
    (port) => !wires.some((w) => w.to_node === nodeId && w.to_port === port.name),
  );
}

export function freshQuestion(
  questions: readonly HumanQuestion[],
  inputs: readonly Port[],
): HumanQuestion {
  const taken = new Set([...questions.map((q) => q.name), ...inputs.map((p) => p.name)]);
  let at = 1;
  while (taken.has(`question${at}`)) at += 1;
  return { name: `question${at}`, type: TEXT };
}

export function questionNameTaken(
  questions: readonly HumanQuestion[],
  inputs: readonly Port[],
  at: number,
  name: string,
): boolean {
  return (
    inputs.some((port) => port.name === name) ||
    questions.some((question, i) => i !== at && question.name === name)
  );
}
