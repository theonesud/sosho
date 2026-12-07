import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useToast } from "../../../shell/lib/toast";
import { api } from "../api/client";
import { marksOf } from "../model/problems";
import type { LibraryItem, Workflow } from "../model/schema/workflow";
import { seedWorkflow } from "../model/workflow-ops";
import {
  type EditorState,
  initialState,
  isDirty,
  NO_RESOLVER,
  reduce,
} from "../parts/editor-state";
import type { CatalogData } from "./catalog";
import { loadFailureText, runSave, versionToOpen } from "./save-flow";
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
  const opened = versionToOpen(latest, wanted);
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
          setLoaded({ kind: "failed", message: loadFailureText(error) });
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
  const toast = useToast();
  const onFailure = useCallback((message: string) => toast.danger(message), [toast]);
  const signatures = useSignatures(state.workflow.nodes, library, onFailure);
  useEffect(() => {
    dispatch({ type: "resolver", resolver: signatures.resolver });
  }, [signatures.resolver]);

  const save = useCallback(async (): Promise<number | null> => {
    const result = await runSave(
      state,
      (request) => api.save(request.id, request.workflow, request.baseVersion),
      dispatch,
    );
    return result.kind === "saved" ? result.version : null;
  }, [state]);

  const marks = useMemo(
    () => marksOf(state.problems, state.workflow),
    [state.problems, state.workflow],
  );
  return { state, dispatch, dirty: isDirty(state), marks, signatures, save };
}
