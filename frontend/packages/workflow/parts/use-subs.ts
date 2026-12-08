import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { PortedWorkflow } from "../model/ports";
import type { Workflow } from "../model/schema/workflow";
import { missingRefs, type Resolve, subKey } from "../scene/subs";

const cache = new Map<string, Promise<PortedWorkflow>>();

function fetchVersion(workflowId: string, version: number | null): Promise<PortedWorkflow> {
  if (version === null) return api.portedVersion(workflowId, null);
  const key = subKey(workflowId, version);
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = api.portedVersion(workflowId, version);
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}

export interface Subs {
  readonly resolve: Resolve;
  readonly failed: ReadonlyMap<string, string>;
}

export function useSubs(workflow: Workflow): Subs {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, PortedWorkflow>>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  const resolve = useMemo<Resolve>(
    () => (workflowId, version) => loaded.get(subKey(workflowId, version)),
    [loaded],
  );
  useEffect(() => {
    const todo = missingRefs(workflow, resolve).filter(
      (ref) => !failed.has(subKey(ref.workflowId, ref.version)),
    );
    let live = true;
    for (const ref of todo) {
      const key = subKey(ref.workflowId, ref.version);
      fetchVersion(ref.workflowId, ref.version)
        .then((found) => live && setLoaded((current) => new Map(current).set(key, found)))
        .catch(
          (error: unknown) =>
            live &&
            setFailed((current) =>
              new Map(current).set(
                key,
                error instanceof Error ? error.message : "The request failed.",
              ),
            ),
        );
    }
    return () => {
      live = false;
    };
  }, [workflow, resolve, failed]);
  return useMemo(() => ({ resolve, failed }), [resolve, failed]);
}
