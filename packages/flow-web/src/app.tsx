import { useEffect, useState } from "react";
import { EditorPage } from "./editor/editor-page";
import { ListPage } from "./list-page";
import { parseRoute, type Route, routeHash } from "./route";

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
  return route.kind === "editor" ? (
    <EditorPage workflowId={route.id} onBack={() => go({ kind: "list" })} />
  ) : (
    <ListPage onOpen={(id) => go({ kind: "editor", id })} />
  );
}
