import { isJsonObject, type WorkflowDraft, workflow, workflowDraft } from "../api/schema";
import { toDraft } from "../state/graph";

const isVersioned = (raw: unknown): boolean => isJsonObject(raw) && "id" in raw && "version" in raw;

export function parseImport(text: string): WorkflowDraft {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new Error("The file is not valid JSON.", { cause });
  }
  const parsed = (isVersioned(raw) ? workflow : workflowDraft).safeParse(raw);
  if (!parsed.success) {
    const [first] = parsed.error.issues;
    const where =
      first === undefined || first.path.length === 0 ? "" : ` at ${first.path.join(".")}`;
    throw new Error(`The file is not a workflow${where}.`, { cause: parsed.error });
  }
  return toDraft(parsed.data);
}
