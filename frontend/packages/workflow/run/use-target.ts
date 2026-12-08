import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { PortedWorkflow } from "../model/ports";
import { rootOf } from "./root";
import { drawnSource } from "./run-facts";

export type Target =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly rootRunId: string;
      readonly workflowId: string;
      readonly name: string;
      readonly workflow: PortedWorkflow;
      readonly version: number;
      readonly latest: number | null;
      readonly prefix: readonly string[];
      readonly failedNode: string | null;
    };

async function load(runId: string): Promise<Target> {
  const { run, detail, prefix } = await rootOf(runId);
  const stored = detail.workflow;
  const [summary, drawn] = await Promise.all([
    api.summary(run.workflow_id),
    drawnSource(stored) === "stored" && stored !== null
      ? api.portedFrom(stored)
      : api.portedVersion(run.workflow_id, run.version),
  ]);
  return {
    kind: "ready",
    rootRunId: run.id,
    workflowId: run.workflow_id,
    name: summary.name,
    workflow: drawn,
    version: run.version,
    latest: summary.latest_version,
    prefix,
    failedNode: detail.failed_node,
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
