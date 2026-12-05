import { useEffect, useState } from "react";
import { messageOf } from "../../../shell/lib/message-of";
import { api } from "../api/client";
import type { NodeRun } from "../model/schema/run";

export interface NodeHistory {
  readonly history: readonly NodeRun[];
  readonly failure: string | null;
}

const EMPTY: NodeHistory = { history: [], failure: null };

export function useHistory(runId: string | null, trigger: string): NodeHistory {
  const [state, setState] = useState<NodeHistory>(EMPTY);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the trigger reloads the history
  useEffect(() => {
    if (runId === null) {
      setState(EMPTY);
      return;
    }
    let live = true;
    api
      .run(runId)
      .then((detail) => live && setState({ history: detail.history, failure: null }))
      .catch((error: unknown) => live && setState({ history: [], failure: messageOf(error) }));
    return () => {
      live = false;
    };
  }, [runId, trigger]);
  return state;
}
