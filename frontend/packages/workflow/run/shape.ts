import { KINDS } from "../model/kinds";
import type { WorkflowNode } from "../model/schema/workflow";
import type { Attempt } from "../parts/run-state";
import { valueText } from "../parts/values";
import type { NodeShape } from "../scene/layout";

export const LINE_ROW = 28;

export const FIXED_SHAPE: NodeShape = { lead: LINE_ROW, outputExtra: new Map() };

export interface NodeLine {
  readonly text: string;
  readonly tone: "danger" | "waiting" | null;
}

function firstLine(text: string): string {
  return (text.trim().split("\n")[0] ?? "").trim();
}

export function nodeLine(node: WorkflowNode, attempt: Attempt | undefined): NodeLine {
  if (!attempt) return { text: "", tone: null };
  const lead = KINDS[node.type].lead;
  if (lead?.kind === "ask" && attempt.status === lead.status) {
    return { text: "Waiting for an answer", tone: "waiting" };
  }
  if (attempt.status === "running") {
    const step = attempt.steps.at(-1) ?? firstLine(attempt.text);
    return { text: step === "" ? "Working" : firstLine(step), tone: null };
  }
  if (attempt.status === "done") {
    const first = Object.values(attempt.outputs)[0];
    return { text: first === undefined ? "" : firstLine(valueText(first)), tone: null };
  }
  if (attempt.error !== null) return { text: firstLine(attempt.error), tone: "danger" };
  return { text: "", tone: null };
}
