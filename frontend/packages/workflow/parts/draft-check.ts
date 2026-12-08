import type { CheckResult } from "../model/schema/workflow";

export const CHECK_DELAY_MS = 150;

export interface CheckState {
  readonly result: CheckResult | null;
  readonly newest: number;
  readonly failure: string | null;
}

export type CheckAction =
  | { readonly type: "sent"; readonly ticket: number }
  | { readonly type: "received"; readonly ticket: number; readonly result: CheckResult }
  | { readonly type: "failed"; readonly ticket: number; readonly message: string };

export const NO_CHECK: CheckState = { result: null, newest: 0, failure: null };

export function reduceCheck(state: CheckState, action: CheckAction): CheckState {
  switch (action.type) {
    case "sent":
      return { ...state, newest: Math.max(state.newest, action.ticket) };
    case "received":
      return action.ticket === state.newest
        ? { ...state, result: action.result, failure: null }
        : state;
    case "failed":
      return action.ticket === state.newest ? { ...state, failure: action.message } : state;
  }
}

export function checkDelay(hasResult: boolean, sameLoad: boolean): number {
  return hasResult && sameLoad ? CHECK_DELAY_MS : 0;
}
