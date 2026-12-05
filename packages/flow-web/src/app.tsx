import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo } from "react";
import { createGuard, unloadBlocked } from "./nav/guard";
import { GuardContext, LeaveDialog } from "./nav/leave";
import { installGuard, navigate, screenOf, useRoute } from "./route";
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
  const guard = useMemo(createGuard, []);
  useEffect(() => {
    const release = installGuard(guard);
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!unloadBlocked(guard)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      release();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [guard]);
  return (
    <GuardContext.Provider value={guard}>
      {screenOf(route) === "not-found" ? <NotFound /> : <Workspace />}
      <LeaveDialog guard={guard} />
    </GuardContext.Provider>
  );
}
