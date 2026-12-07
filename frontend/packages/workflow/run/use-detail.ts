import { useEffect, useState } from "react";
import { messageOf } from "../../../shell/lib/message-of";
import { api } from "../api/client";
import type { NodeRun } from "../model/schema/run";

export interface NodeHistory {
  readonly history: readonly NodeRun[];
  readonly failure: string | null;
}

const EMPTY: NodeHistory = { history: [], failure: null };

interface Loaded {
  readonly runId: string | null;
  readonly value: NodeHistory;
}

export function useHistory(runId: string | null, trigger: string): NodeHistory {
  const [state, setState] = useState<Loaded>({ runId: null, value: EMPTY });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the trigger reloads the history
  useEffect(() => {
    if (runId === null) {
      setState({ runId: null, value: EMPTY });
      return;
    }
    let live = true;
    api
      .run(runId)
      .then(
        (detail) => live && setState({ runId, value: { history: detail.history, failure: null } }),
      )
      .catch(
        (error: unknown) =>
          live && setState({ runId, value: { history: [], failure: messageOf(error) } }),
      );
    return () => {
      live = false;
    };
  }, [runId, trigger]);
  return state.runId === runId ? state.value : EMPTY;
}
