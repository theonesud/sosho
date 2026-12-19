import { useMemo } from "react";
import type { PaletteItem } from "../../../shell/commands/command";
import { useRegisterItems } from "../../../shell/commands/registry";
import { navigate } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { RUNS_SHOWN } from "./panel-model";
import { runRows } from "./run-list";
import { useWorkspace } from "./workspace-context";

const RECENT_RUNS = RUNS_SHOWN;

export function WorkflowPaletteSource() {
  const { items, runList, waiting } = useWorkspace();
  const entries = useMemo<readonly PaletteItem[]>(() => {
    const list = items ?? [];
    const names = new Map(list.map((item) => [item.id, item.name]));
    const workflows = list.map((item) => ({
      id: `workflow.open.${item.id}`,
      label: item.name,
      group: "Workflows",
      run: () =>
        navigate({
          kind: "workflow",
          id: item.id,
          version: item.latest_version,
          runId: null,
          node: null,
        }),
    }));
    const runs = runRows(runList.runs ?? [], names, waiting)
      .filter((row) => names.has(row.workflowId))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, RECENT_RUNS)
      .map((row) => ({
        id: `workflow.run.${row.runId}`,
        label: row.name,
        group: "Recent runs",
        hint: formatTimestamp(row.startedAt),
        run: () =>
          navigate({
            kind: "workflow",
            id: row.workflowId,
            version: row.version,
            runId: row.runId,
            node: null,
          }),
      }));
    return [...workflows, ...runs];
  }, [items, runList.runs, waiting]);
  useRegisterItems("workflow", entries);
  return null;
}
