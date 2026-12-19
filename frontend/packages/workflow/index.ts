import type { ShellPackage } from "../../shell/package";
import { isRoute, workflowRoutes } from "./model/route";
import { WaitingRail, WorkflowsPane } from "./tabs/panel";
import { WorkspaceScreen } from "./tabs/workspace";
import { WorkspaceProvider } from "./tabs/workspace-context";
import { helpRows } from "./view/help-rows";
import "./styles/run.css";

export const workflowPackage: ShellPackage = {
  id: "workflow",
  section: { id: "workflow", label: "Workflows", icon: "workflow" },
  tabs: [{ id: "workflows", label: "Workflows", Rail: WaitingRail, Pane: WorkflowsPane }],
  screens: [
    {
      id: "workspace",
      matches: (route) => isRoute(route) && route.kind !== "not-found",
      Screen: WorkspaceScreen,
    },
  ],
  routes: workflowRoutes,
  Provider: WorkspaceProvider,
  shortcuts: helpRows(false),
};
