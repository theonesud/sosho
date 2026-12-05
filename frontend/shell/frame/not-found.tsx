import { Button } from "@ui-sdk/react/button";
import type { RouteCodec } from "../package";
import { EmptyState } from "../ui/primitives";
import { navigate } from "./router";

export function NotFound({ routes }: { readonly routes: RouteCodec }) {
  return (
    <main className="not-found">
      <EmptyState
        icon="workflow"
        title="Page not found"
        action={
          <Button data-variant="secondary" onClick={() => navigate(routes.home)}>
            {routes.homeLabel}
          </Button>
        }
      >
        This address does not match a page.
      </EmptyState>
    </main>
  );
}
