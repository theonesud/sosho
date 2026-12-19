import type { ShellPackage } from "../../shell/package";
import { WORKFLOW_COMMANDS } from "./commands";
import { isRoute, workflowRoutes } from "./model/route";
import { WorkflowPaletteSource } from "./tabs/palette-source";
import { WaitingRail, WorkflowsPane } from "./tabs/panel";
import { WorkspaceScreen } from "./tabs/workspace";
import { WorkspaceProvider } from "./tabs/workspace-context";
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
  commands: WORKFLOW_COMMANDS,
  PaletteSource: WorkflowPaletteSource,
};
