import { createContext, useContext, useEffect, useRef } from "react";

export interface ProblemSink {
  readonly epoch: number;
  readonly report: (nodeId: string, path: string, message: string | null) => void;
}

interface Scope {
  readonly nodeId: string;
  readonly sink: ProblemSink;
}

const ScopeContext = createContext<Scope | null>(null);

export const ProblemScope = ScopeContext.Provider;

export function useReportProblem(path: string, message: string | null): void {
  const scope = useContext(ScopeContext);
  const report = useRef<ProblemSink["report"] | null>(null);
  const reporter = scope?.sink.report ?? null;
  useEffect(() => {
    report.current = reporter;
  });
  const nodeId = scope?.nodeId;
  const epoch = scope?.sink.epoch;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new epoch reports the problem again
  useEffect(() => {
    if (nodeId === undefined) return;
    report.current?.(nodeId, path, message);
    return () => report.current?.(nodeId, path, null);
  }, [nodeId, path, message, epoch]);
}

export function useProblemEpoch(): number {
  return useContext(ScopeContext)?.sink.epoch ?? 0;
}

export function ProblemReport({ path, message }: { path: string; message: string | null }) {
  useReportProblem(path, message);
  return null;
}
