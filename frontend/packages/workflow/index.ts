import type { ShellPackage } from "../../shell/package";
import { isRoute, workflowRoutes } from "./model/route";
import { RunsPane, SoundToggle, WaitingBadge, WaitingRail, WorkflowsPane } from "./tabs/panel";
import { WorkspaceScreen } from "./tabs/workspace";
import { WorkspaceProvider } from "./tabs/workspace-context";
import "./styles/run.css";

export const workflowPackage: ShellPackage = {
  id: "workflow",
  section: { id: "workflow", label: "Workflows", icon: "workflow" },
  tabs: [
    { id: "workflows", label: "Workflows", Pane: WorkflowsPane },
    { id: "runs", label: "Runs", Badge: WaitingBadge, Rail: WaitingRail, Pane: RunsPane },
  ],
  screens: [
    {
      id: "workspace",
      matches: (route) => isRoute(route) && route.kind !== "not-found",
      Screen: WorkspaceScreen,
    },
  ],
  routes: workflowRoutes,
  Provider: WorkspaceProvider,
  Footer: SoundToggle,
};
