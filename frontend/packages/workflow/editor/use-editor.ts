import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api } from "../api/client";
import { type PortedWorkflow, withPorts } from "../model/ports";
import { marksOf } from "../model/problems";
import type { CheckResult, Workflow } from "../model/schema/workflow";
import { seedWorkflow } from "../model/workflow-ops";
import { type EditorState, initialState, isDirty, reduce } from "../parts/editor-state";
import type { CatalogData } from "./catalog";
import { loadFailureText, runSave, versionToOpen } from "./save-flow";
import { useDraftCheck } from "./use-draft-check";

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
  readonly ported: PortedWorkflow;
  readonly check: CheckResult;
  readonly ready: boolean;
  readonly save: () => Promise<number | null>;
}

const NO_RESULT: CheckResult = { problems: [], derived: {}, updates: {}, sources: {} };

export function useEditor(workflow: Workflow, latest: number, opened: number): Editor {
  const [state, dispatch] = useReducer(reduce, undefined, () =>
    initialState(workflow, latest, opened),
  );
  const draft = useDraftCheck(state.workflow, `${state.loadId}:${state.openedVersion}`);
  const check = draft.result ?? NO_RESULT;
  const ported = useMemo(
    () => withPorts(state.workflow, check.derived),
    [state.workflow, check.derived],
  );

  const save = useCallback(async (): Promise<number | null> => {
    const result = await runSave(
      state,
      (request) => api.save(request.id, request.workflow, request.baseVersion),
      dispatch,
    );
    return result.kind === "saved" ? result.version : null;
  }, [state]);

  const marks = useMemo(() => marksOf(check.problems, ported), [check.problems, ported]);
  return {
    state,
    dispatch,
    dirty: isDirty(state),
    marks,
    ported,
    check,
    ready: draft.arrived,
    save,
  };
}
