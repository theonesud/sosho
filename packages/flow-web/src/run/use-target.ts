import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Workflow } from "../api/schema";

export type Target =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly rootRunId: string;
      readonly workflowId: string;
      readonly name: string;
      readonly workflow: Workflow;
      readonly version: number;
      readonly latest: number | null;
    };

const MAX_DEPTH = 16;

async function rootOf(runId: string) {
  let detail = await api.run(runId);
  for (let depth = 0; detail.run.parent_run_id !== null && depth < MAX_DEPTH; depth += 1) {
    detail = await api.run(detail.run.parent_run_id);
  }
  return detail.run;
}

async function load(runId: string): Promise<Target> {
  const run = await rootOf(runId);
  const [summary, record] = await Promise.all([
    api.summary(run.workflow_id),
    api.version(run.workflow_id, run.version),
  ]);
  return {
    kind: "ready",
    rootRunId: run.id,
    workflowId: run.workflow_id,
    name: summary.name,
    workflow: record.workflow,
    version: run.version,
    latest: summary.latest_version,
  };
}

export function useTarget(runId: string): Target {
  const [target, setTarget] = useState<Target>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    setTarget({ kind: "loading" });
    load(runId)
      .then((value) => live && setTarget(value))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The run did not load.";
        if (live) setTarget({ kind: "failed", message });
      });
    return () => {
      live = false;
    };
  }, [runId]);
  return target;
}
