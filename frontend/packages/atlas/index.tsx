import type { ReactNode } from "react";
import type { ShellPackage } from "../../shell/package";
import { atlasRoutes, isAtlasRoute } from "./model/route";
import { AtlasProvider } from "./tabs/atlas-context";
import { AtlasPane } from "./tabs/panel";
import { RepositoriesSettings } from "./tabs/repositories-settings";
import { ATLAS_HELP_ROWS } from "./view/atlas-canvas";
import { AtlasFolderPicker } from "./view/atlas-folder-picker";
import { AtlasScreen } from "./view/atlas-screen";
import "./styles/atlas.css";
import "./styles/atlas-inspector.css";
import "./styles/atlas-snapshots.css";

function AtlasShellProvider({ children }: { readonly children: ReactNode }) {
  return (
    <AtlasProvider>
      {children}
      <AtlasFolderPicker />
    </AtlasProvider>
  );
}

export const atlasPackage: ShellPackage = {
  id: "atlas",
  section: { id: "atlas", label: "Atlas", icon: "atlas" },
  tabs: [
    {
      id: "atlas",
      label: "Atlas",
      Pane: AtlasPane,
      activeFor: (route) => isAtlasRoute(route),
    },
  ],
  screens: [
    {
      id: "atlas-canvas",
      matches: (route) => isAtlasRoute(route),
      Screen: AtlasScreen,
    },
  ],
  routes: atlasRoutes,
  Provider: AtlasShellProvider,
  settingsPages: [{ id: "repositories", label: "Repositories", Page: RepositoriesSettings }],
  shortcuts: ATLAS_HELP_ROWS,
};
