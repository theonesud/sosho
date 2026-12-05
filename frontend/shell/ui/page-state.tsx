import type { ReactNode } from "react";
import { Callout } from "./callout";

export type PageStateValue<Ready extends { readonly kind: "ready" }> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | Ready;

interface PageStateProps<Ready extends { readonly kind: "ready" }> {
  readonly state: PageStateValue<Ready>;
  readonly failedTitle: string;
  readonly children: (ready: Ready) => ReactNode;
}

export function PageState<Ready extends { readonly kind: "ready" }>({
  state,
  failedTitle,
  children,
}: PageStateProps<Ready>) {
  if (state.kind === "loading") return <p className="page-note">Loading</p>;
  if (state.kind === "failed") {
    return (
      <div className="page-note">
        <Callout tone="danger" title={failedTitle}>
          {state.message}
        </Callout>
      </div>
    );
  }
  return children(state);
}
