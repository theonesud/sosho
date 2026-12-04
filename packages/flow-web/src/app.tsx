import { useEffect, useState } from "react";
import { EditorPage } from "./editor/editor-page";
import { ListPage } from "./list-page";
import { parseRoute, type Route, routeHash } from "./route";
import { PendingIndicator } from "./run/pending";
import { RunPage } from "./run/run-page";

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const go = (next: Route) => {
    window.location.hash = routeHash(next);
  };
  return (
    <>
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
    </>
  );
}
