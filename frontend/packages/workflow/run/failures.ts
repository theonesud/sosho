export type FailureSource = "detail" | "requests" | "stream";

export interface Failures {
  readonly detail: string | null;
  readonly requests: string | null;
  readonly stream: string | null;
}

export const NO_FAILURES: Failures = { detail: null, requests: null, stream: null };

export type FailureAction =
  | { readonly type: "failed"; readonly source: FailureSource; readonly message: string }
  | { readonly type: "loaded"; readonly source: FailureSource };

export function reduceFailures(state: Failures, action: FailureAction): Failures {
  const value = action.type === "failed" ? action.message : null;
  return state[action.source] === value ? state : { ...state, [action.source]: value };
}

export function failureOf(state: Failures): string | null {
  return state.detail ?? state.requests ?? state.stream;
}
