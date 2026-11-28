import { Button } from "@ui-sdk/react/button";
import { navigate, screenOf, useRoute } from "./route";
import { EmptyState } from "./ui/primitives";
import { Workspace } from "./workspace/workspace";

function NotFound() {
  return (
    <main className="not-found">
      <EmptyState
        icon="workflow"
        title="Page not found"
        action={
          <Button data-variant="secondary" onClick={() => navigate({ kind: "home", runId: null })}>
            Go to workflows
          </Button>
        }
      >
        This address does not match a page.
      </EmptyState>
    </main>
  );
}

export function App() {
  const route = useRoute();
  return screenOf(route) === "not-found" ? <NotFound /> : <Workspace />;
}
