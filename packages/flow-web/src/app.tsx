import { useEffect, useMemo, useRef, useState } from "react";
import { EditorPage } from "./editor/editor-page";
import { ListPage } from "./list-page";
import { createGuard, handleHashChange, unloadBlocked } from "./nav/guard";
import { GuardContext, LeaveDialog } from "./nav/leave";
import { parseRoute, type Route, routeHash } from "./route";
import { PendingIndicator } from "./run/pending";
import { RunPage } from "./run/run-page";

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const guard = useMemo(createGuard, []);
  const committed = useRef(window.location.hash);
  useEffect(() => {
    const onChange = () =>
      handleHashChange(guard, committed.current, window.location.hash, {
        restore: (hash) => window.history.pushState(null, "", hash),
        apply: (hash) => {
          committed.current = hash;
          if (window.location.hash !== hash) window.location.hash = hash;
          setRoute(parseRoute(hash));
        },
      });
    const onUnload = (event: BeforeUnloadEvent) => {
      if (unloadBlocked(guard, event)) event.returnValue = "";
    };
    window.addEventListener("hashchange", onChange);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("hashchange", onChange);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [guard]);
  const go = (next: Route) => {
    guard.attempt(() => {
      window.location.hash = routeHash(next);
    });
  };
  return (
    <GuardContext.Provider value={guard}>
      {route.kind === "run" ? (
        <RunPage
          key={route.runId}
          runId={route.runId}
          node={route.node}
          onEditor={(id) => go({ kind: "editor", id })}
          onOpenRun={(id, runId) => go({ kind: "run", id, runId, node: null })}
          onOpenWorkflow={(id) => go({ kind: "editor", id })}
        />
      ) : route.kind === "editor" ? (
        <EditorPage
          workflowId={route.id}
          onBack={() => go({ kind: "list" })}
          onOpenWorkflow={(id) => go({ kind: "editor", id })}
          onOpenRun={(runId) => go({ kind: "run", id: route.id, runId, node: null })}
        />
      ) : (
        <ListPage onOpen={(id) => go({ kind: "editor", id })} />
      )}
      <PendingIndicator
        onOpen={(request) =>
          go({
            kind: "run",
            id: request.workflow_id,
            runId: request.run_id,
            node: request.node_id,
          })
        }
      />
      <LeaveDialog guard={guard} />
    </GuardContext.Provider>
  );
}
