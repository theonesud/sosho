import { useMemo } from "react";
import type { PortedWorkflow } from "../model/ports";
import type { Subs } from "../parts/use-subs";
import { type GraphLayout, layoutGraph } from "../scene/layout";
import { FIXED_SHAPE } from "./shape";

export function useRunLayout(
  workflow: PortedWorkflow,
  subs: Subs,
  collapsed: ReadonlySet<string>,
): GraphLayout {
  return useMemo(
    () =>
      layoutGraph(workflow, new Map(), {
        shape: () => FIXED_SHAPE,
        frames: { resolve: subs.resolve, collapsed, failures: subs.failed },
      }),
    [workflow, subs.resolve, subs.failed, collapsed],
  );
}
