import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { NodeRun } from "../api/run-schema";

export function useHistory(runId: string | null, trigger: string): readonly NodeRun[] {
  const [history, setHistory] = useState<readonly NodeRun[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the trigger reloads the history
  useEffect(() => {
    if (runId === null) {
      setHistory([]);
      return;
    }
    let live = true;
    api
      .run(runId)
      .then((detail) => live && setHistory(detail.history))
      .catch(() => live && setHistory([]));
    return () => {
      live = false;
    };
  }, [runId, trigger]);
  return history;
}
