import { useMemo } from "react";
import type { PortedWorkflow } from "../model/ports";
import { withPathId } from "../model/workflow-ops";
import type { StreamState } from "../parts/run-state";
import type { Subs } from "../parts/use-subs";
import { type GraphLayout, layoutGraph } from "../scene/layout";
import { attemptAt } from "./scope-view";
import { shapeOf } from "./shape";

export function useRunLayout(
  workflow: PortedWorkflow,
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
