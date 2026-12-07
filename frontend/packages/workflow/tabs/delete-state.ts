export interface PendingDelete {
  readonly id: string;
  readonly name: string;
}

export interface DeleteView {
  readonly name: string;
  readonly error: string | null;
  readonly pending: boolean;
}

export type DeleteState =
  | { readonly kind: "closed"; readonly shown: DeleteView | null }
  | { readonly kind: "asking"; readonly target: PendingDelete; readonly error: string | null }
  | { readonly kind: "deleting"; readonly target: PendingDelete };

export const CLOSED: DeleteState = { kind: "closed", shown: null };

export const askDelete = (target: PendingDelete): DeleteState => ({
  kind: "asking",
  target,
  error: null,
});

export function cancelDelete(state: DeleteState): DeleteState {
  if (state.kind === "closed") return state;
  const error = state.kind === "asking" ? state.error : null;
  return { kind: "closed", shown: { name: state.target.name, error, pending: false } };
}

export const startDelete = (target: PendingDelete): DeleteState => ({ kind: "deleting", target });

export function finishDelete(target: PendingDelete, failure: string | null): DeleteState {
  if (failure === null) {
    return { kind: "closed", shown: { name: target.name, error: null, pending: true } };
  }
  return { kind: "asking", target, error: failure };
}

export function deleteView(state: DeleteState): DeleteView | null {
  switch (state.kind) {
    case "closed":
      return state.shown;
    case "asking":
      return { name: state.target.name, error: state.error, pending: false };
    case "deleting":
      return { name: state.target.name, error: null, pending: true };
  }
}
