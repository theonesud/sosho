import type { FormField } from "../forms/forms";
import type { Workflow } from "../model/schema/workflow";

export interface StartField extends FormField {
  readonly required: boolean;
}

export interface StartSnapshot {
  readonly fields: readonly StartField[];
  readonly note: string;
}

export function startFields(workflow: Workflow): readonly StartField[] {
  const start = workflow.nodes.find((node) => node.type === "start");
  if (start?.type !== "start") return [];
  return start.settings.inputs.map((port) => ({
    name: port.name,
    type: port.type,
    initial: port.default,
    required: port.default === null,
  }));
}

export function startSnapshot(
  workflow: Workflow,
  version: number,
  needsSave: boolean,
): StartSnapshot {
  return {
    fields: startFields(workflow),
    note: needsSave ? "The current edit is saved first." : `Version ${version}`,
  };
}
