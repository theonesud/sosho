import { api } from "../api/client";

const MAX_DEPTH = 16;

export async function rootOf(runId: string) {
  const prefix: string[] = [];
  let detail = await api.run(runId);
  for (let depth = 0; detail.run.parent_run_id !== null && depth < MAX_DEPTH; depth += 1) {
    if (detail.run.parent_node_id !== null) prefix.unshift(detail.run.parent_node_id);
    detail = await api.run(detail.run.parent_run_id);
  }
  return { run: detail.run, detail, prefix };
}

const roots = new Map<string, string>();

export async function rootRunId(runId: string): Promise<string> {
  const known = roots.get(runId);
  if (known !== undefined) return known;
  const found = (await rootOf(runId)).run.id;
  roots.set(runId, found);
  return found;
}
