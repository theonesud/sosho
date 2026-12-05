import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ApiError, api, workflowProblems } from "../api/client";
import type { LibraryItem, Workflow } from "../api/schema";
import { marksOf } from "../problems/marks";
import {
  type EditorState,
  initialState,
  isDirty,
  NO_RESOLVER,
  reduce,
} from "../state/editor-state";
import { seedWorkflow } from "../state/workflow-ops";
import type { CatalogData } from "./catalog";
import { type Signatures, useSignatures } from "./use-signatures";

export type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "ready";
      readonly catalog: CatalogData;
      readonly workflow: Workflow;
      readonly version: number;
      readonly latest: number;
      readonly name: string;
    };

async function fetchAll(workflowId: string, wanted: number | null): Promise<Loaded> {
  const [roles, prompts, skills, tools, library, workflows, summary] = await Promise.all([
    api.roles(),
    api.prompts(),
    api.skills(),
    api.tools(),
    api.library(),
    api.listWorkflows(),
    api.summary(workflowId),
  ]);
  const catalog: CatalogData = { roles, prompts, skills, tools, library, workflows };
  if (summary.latest_version === null) {
    return {
      kind: "ready",
      catalog,
      workflow: seedWorkflow(workflowId),
      version: 0,
      latest: 0,
      name: summary.name,
    };
  }
  const latest = summary.latest_version;
  const opened = wanted !== null && wanted <= latest ? wanted : latest;
  const record = await api.version(workflowId, opened);
  return {
    kind: "ready",
    catalog,
    workflow: record.workflow,
    version: record.version,
    latest,
    name: summary.name,
  };
}

export function useLoaded(workflowId: string, wanted: number | null): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const shown = useRef(workflowId);
  useEffect(() => {
    let live = true;
    if (shown.current !== workflowId) setLoaded({ kind: "loading" });
    shown.current = workflowId;
    fetchAll(workflowId, wanted)
      .then((value) => live && setLoaded(value))
      .catch((error: unknown) => {
        if (live) {
          const message = error instanceof Error ? error.message : "The workflow did not load.";
          setLoaded({ kind: "failed", message });
        }
      });
    return () => {
      live = false;
    };
  }, [workflowId, wanted]);
  return loaded;
}

export interface Editor {
  readonly state: EditorState;
  readonly dispatch: (action: Parameters<typeof reduce>[1]) => void;
  readonly dirty: boolean;
  readonly marks: ReturnType<typeof marksOf>;
  readonly signatures: Signatures;
  readonly save: () => Promise<number | null>;
}

export function useEditor(
  workflow: Workflow,
  latest: number,
  opened: number,
  library: readonly LibraryItem[],
): Editor {
  const [state, dispatch] = useReducer(reduce, undefined, () =>
    initialState(workflow, latest, NO_RESOLVER, opened),
  );
  const onFailure = useCallback((message: string) => dispatch({ type: "failed", message }), []);
  const signatures = useSignatures(state.workflow.nodes, library, onFailure);
  useEffect(() => {
    dispatch({ type: "resolver", resolver: signatures.resolver });
  }, [signatures.resolver]);

  const save = useCallback(async (): Promise<number | null> => {
    dispatch({ type: "saving" });
    const snapshot = state.workflow;
    try {
      const response = await api.save(snapshot.id, snapshot, state.baseVersion);
      dispatch({ type: "saved", response, workflow: snapshot });
      return response.version;
    } catch (error) {
      if (error instanceof ApiError && error.code === "version_conflict") {
        dispatch({ type: "conflict" });
      } else if (error instanceof ApiError && error.code === "workflow_invalid") {
        dispatch({
          type: "refused",
          problems: workflowProblems(error),
          message: "The workflow was not saved. The backend refused its settings.",
        });
      } else {
        const message = error instanceof Error ? error.message : "The save failed.";
        dispatch({ type: "failed", message });
      }
      return null;
    }
  }, [state.workflow, state.baseVersion]);

  const marks = useMemo(
    () => marksOf(state.problems, state.workflow),
    [state.problems, state.workflow],
  );
  return { state, dispatch, dirty: isDirty(state), marks, signatures, save };
}
