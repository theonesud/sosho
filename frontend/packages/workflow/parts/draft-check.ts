import type { CheckResult } from "../model/schema/workflow";

export const CHECK_DELAY_MS = 150;

export interface CheckState {
  readonly result: CheckResult | null;
  readonly newest: number;
  readonly failureKey: string | null;
  readonly resultKey: string | null;
  readonly failure: string | null;
}

export type CheckAction =
  | { readonly type: "sent"; readonly ticket: number; readonly loadKey: string }
  | {
      readonly type: "received";
      readonly ticket: number;
      readonly loadKey: string;
      readonly result: CheckResult;
    }
  | {
      readonly type: "failed";
      readonly ticket: number;
      readonly loadKey: string;
      readonly message: string;
    };

export const NO_CHECK: CheckState = {
  result: null,
  newest: 0,
  failureKey: null,
  resultKey: null,
  failure: null,
};

export function reduceCheck(state: CheckState, action: CheckAction): CheckState {
  switch (action.type) {
    case "sent":
      return action.ticket > state.newest ? { ...state, newest: action.ticket } : state;
    case "received":
      return action.ticket === state.newest
        ? {
            ...state,
            result: action.result,
            resultKey: action.loadKey,
            failure: null,
            failureKey: null,
          }
        : state;
    case "failed":
      return action.ticket === state.newest
        ? { ...state, failure: action.message, failureKey: action.loadKey }
        : state;
  }
}

export function checkDelay(hasResult: boolean, sameLoad: boolean): number {
  return hasResult && sameLoad ? CHECK_DELAY_MS : 0;
}

export function checkArrived(state: CheckState, loadKey: string): boolean {
  if (state.resultKey === loadKey) return true;
  return state.failure !== null && state.failureKey === loadKey;
}
