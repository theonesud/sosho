import { useEffect, useReducer, useRef } from "react";
import { api } from "../api/client";
import type { CheckResult, Workflow } from "../model/schema/workflow";
import { checkArrived, checkDelay, NO_CHECK, reduceCheck } from "../parts/draft-check";

export interface DraftCheck {
  readonly result: CheckResult | null;
  readonly failure: string | null;
  readonly arrived: boolean;
}

export function useDraftCheck(workflow: Workflow, loadKey: string): DraftCheck {
  const [state, dispatch] = useReducer(reduceCheck, NO_CHECK);
  const ticket = useRef(0);
  const shown = useRef({ hasResult: false, loadKey });
  shown.current.hasResult = state.result !== null;
  useEffect(() => {
    const sameLoad = shown.current.loadKey === loadKey;
    shown.current.loadKey = loadKey;
    const delay = checkDelay(shown.current.hasResult, sameLoad);
    const timer = setTimeout(() => {
      ticket.current += 1;
      const mine = ticket.current;
      dispatch({ type: "sent", ticket: mine, loadKey });
      api.check(workflow).then(
        (result) => dispatch({ type: "received", ticket: mine, loadKey, result }),
        (error: unknown) =>
          dispatch({
            type: "failed",
            ticket: mine,
            loadKey,
            message: error instanceof Error ? error.message : "The check failed.",
          }),
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [workflow, loadKey]);
  return {
    result: state.result,
    failure: state.failure,
    arrived: checkArrived(state, loadKey),
  };
}
