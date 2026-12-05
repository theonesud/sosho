import { versionRecordSchema, type Workflow, workflowSchema } from "../model/schema/workflow";

export function parseImport(text: string): Workflow {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new Error("The file is not valid JSON.", { cause });
  }
  const record = versionRecordSchema.safeParse(raw);
  if (record.success) return record.data.workflow;
  const parsed = workflowSchema.safeParse(raw);
  if (!parsed.success) {
    const [first] = parsed.error.issues;
    const where =
      first === undefined || first.path.length === 0 ? "" : ` at ${first.path.join(".")}`;
    throw new Error(`The file is not a workflow${where}.`, { cause: parsed.error });
  }
  return parsed.data;
}

export function exportText(workflow: Workflow): string {
  return JSON.stringify(workflow, null, 2);
}

export function nameFromFile(fileName: string): string {
  const base = fileName.replace(/\.json$/i, "").trim();
  return (base || "Imported workflow").slice(0, 200);
}
