import { useCallback, useState } from "react";
import { ApiError, api } from "../api/client";
import type { Workflow, WorkflowSummary } from "../api/schema";
import { messageOf } from "../message-of";
import { navigate } from "../route";
import { ACTIVE_RUN_TEXT, duplicateName, freeIds, nextAfterDelete } from "./ids";
import { nameFromFile, parseImport } from "./import-file";

export interface DuplicateSource {
  readonly id: string;
  readonly name: string;
  readonly version: number;
}

interface Options {
  readonly workflowId: string | null;
  readonly summaries: readonly WorkflowSummary[];
  readonly refresh: () => void;
}

export function deleteFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return ACTIVE_RUN_TEXT;
  return messageOf(error);
}

async function createFree(base: string, name: string, taken: ReadonlySet<string>) {
  for (const id of freeIds(base, taken)) {
    try {
      return await api.createWorkflow(id, name);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
    }
  }
  throw new Error("No free name was found for this workflow.");
}

export function useWorkflowActions({ workflowId, summaries, refresh }: Options) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState<readonly string[]>([]);
  const taken = useCallback(() => new Set(summaries.map((item) => item.id)), [summaries]);

  const create = useCallback(
    async (base: string, name: string, content: (() => Promise<Workflow>) | null) => {
      setBusy(true);
      setError(null);
      try {
        const workflow = content === null ? null : await content();
        const made = await createFree(base, name, taken());
        if (workflow !== null) await api.save(made.id, { ...workflow, id: made.id }, 0);
        refresh();
        navigate({
          kind: "workflow",
          id: made.id,
          version: workflow === null ? null : 1,
          runId: null,
          node: null,
        });
      } catch (caught) {
        setError(messageOf(caught));
      } finally {
        setBusy(false);
      }
    },
    [refresh, taken],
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
        refresh();
        return null;
      } catch (caught) {
        return messageOf(caught);
      }
    },
    [refresh],
  );
  const rename = useCallback(
    (name: string) =>
      workflowId === null ? Promise.resolve("No workflow is open.") : renameById(workflowId, name),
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
        const next = nextAfterDelete(summaries, id);
        const route = next
          ? ({ kind: "workflow", id: next, version: null, runId: null, node: null } as const)
          : ({ kind: "home", runId: null } as const);
        navigate(route, { replace: true });
      }
      refresh();
      return null;
    },
    [workflowId, summaries, refresh],
  );
  return { busy, error, gone, createNew, duplicate, importWorkflow, rename, renameById, remove };
}
