import type { Wire } from "../model/schema/workflow";
import {
  type Attempt,
  latestAttempt,
  type NodeStatus,
  pathFrames,
  pathNode,
  type RunData,
  type ScopeRun,
  type StreamState,
  scopeRun,
  statusOf,
} from "../parts/run-state";
import type { GraphLayout } from "../scene/layout";

export interface LabelScope {
  readonly prefix: string;
  readonly wires: readonly Wire[];
  readonly run: RunData | undefined;
}

export function scopeAt(state: StreamState, path: string): ScopeRun {
  return scopeRun(state, pathFrames(path));
}

export function attemptAt(state: StreamState, path: string): Attempt | undefined {
  return latestAttempt(scopeAt(state, path).run, pathNode(path));
}

export function statusAt(state: StreamState, path: string): NodeStatus {
  const scope = scopeAt(state, path);
  if (scope.idle) return "not_run";
  return statusOf(scope.run, pathNode(path));
}

export function labelScopes(layout: GraphLayout, state: StreamState): readonly LabelScope[] {
  return layout.scopes.map((scope) => {
    const frames = scope.prefix === "" ? [] : scope.prefix.slice(0, -1).split("/");
    return { prefix: scope.prefix, wires: scope.workflow.wires, run: scopeRun(state, frames).run };
  });
}

export function selectedPath(prefix: readonly string[], node: string | null): string | null {
  return node === null ? null : [...prefix, node].join("/");
}
