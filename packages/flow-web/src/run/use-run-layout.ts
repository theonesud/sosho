import { useMemo } from "react";
import type { Workflow } from "../api/schema";
import type { Subs } from "../editor/use-subs";
import { type GraphLayout, layoutGraph } from "../layout/layout";
import { withPathId } from "../state/workflow-ops";
import type { StreamState } from "./run-state";
import { attemptAt } from "./scope-view";
import { shapeOf } from "./shape";

export function useRunLayout(
  workflow: Workflow,
  state: StreamState,
  expanded: ReadonlySet<string>,
  subs: Subs,
  collapsed: ReadonlySet<string>,
): GraphLayout {
  return useMemo(
    () =>
      layoutGraph(workflow, new Map(), {
        shape: (path, node) => shapeOf(withPathId(node, path), attemptAt(state, path), expanded),
        frames: { resolve: subs.resolve, collapsed, failures: subs.failed },
      }),
    [workflow, state, expanded, subs.resolve, subs.failed, collapsed],
  );
}
