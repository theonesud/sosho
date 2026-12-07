import { useCallback, useState } from "react";
import { navigate } from "../../../shell/frame/router";
import { messageOf } from "../../../shell/lib/message-of";
import type { ToastApi } from "../../../shell/lib/toast";
import { api } from "../api/client";
import type { Workflow, WorkflowSummary } from "../model/schema/workflow";
import {
  deleteFailure,
  listWithout,
  NO_WORKFLOW_TEXT,
  routeAfterDelete,
  runCreate,
  takenIds,
} from "./action-rules";
import { duplicateName } from "./ids";
import { nameFromFile, parseImport } from "./import-file";

export interface DuplicateSource {
  readonly id: string;
  readonly name: string;
  readonly version: number;
}

interface Options {
  readonly workflowId: string | null;
  readonly summaries: readonly WorkflowSummary[];
  readonly refresh: () => Promise<void>;
  readonly toast: Pick<ToastApi, "danger">;
}

export function useWorkflowActions({ workflowId, summaries, refresh, toast }: Options) {
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState<readonly string[]>([]);
  const taken = useCallback(() => takenIds(summaries), [summaries]);

  const create = useCallback(
    async (base: string, name: string, content: (() => Promise<Workflow>) | null) => {
      setBusy(true);
      try {
        const route = await runCreate(base, name, taken(), {
          content,
          make: api.createWorkflow,
          save: (id, workflow) => api.save(id, workflow, 0),
        });
        await refresh();
        if (route.kind === "workflow") setGone((ids) => ids.filter((id) => id !== route.id));
        navigate(route);
      } catch (caught) {
        toast.danger(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [refresh, taken, toast],
  );

  const createNew = useCallback(() => create("New workflow", "New workflow", null), [create]);
  const duplicate = useCallback(
    (source: DuplicateSource) =>
      create(
        `${source.id}_copy`,
        duplicateName(source.name),
        async () => (await api.version(source.id, source.version)).workflow,
      ),
    [create],
  );
  const importWorkflow = useCallback(
    async (file: File) => {
      const name = nameFromFile(file.name);
      await create(name, name, async () => parseImport(await file.text()));
    },
    [create],
  );

  const renameById = useCallback(
    async (id: string, name: string): Promise<string | null> => {
      try {
        await api.renameWorkflow(id, name);
        await refresh();
        return null;
      } catch (caught) {
        return messageOf(caught);
      }
    },
    [refresh],
  );
  const rename = useCallback(
    (name: string) =>
      workflowId === null ? Promise.resolve(NO_WORKFLOW_TEXT) : renameById(workflowId, name),
    [workflowId, renameById],
  );

  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await api.deleteWorkflow(id);
      } catch (caught) {
        return deleteFailure(caught);
      }
      setGone((ids) => [...ids, id]);
      if (id === workflowId) {
        navigate(routeAfterDelete(listWithout(summaries, gone), id), {
          replace: true,
          force: true,
        });
      }
      await refresh();
      return null;
    },
    [workflowId, summaries, gone, refresh],
  );
  return { busy, gone, createNew, duplicate, importWorkflow, rename, renameById, remove };
}
