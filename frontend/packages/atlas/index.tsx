import type { ReactNode } from "react";
import type { ShellPackage } from "../../shell/package";
import { ATLAS_COMMANDS } from "./commands";
import { atlasRoutes, isAtlasRoute } from "./model/route";
import { AtlasProvider } from "./tabs/atlas-context";
import { AtlasPaletteSource } from "./tabs/palette-source";
import { AtlasPane } from "./tabs/panel";
import { RepositoriesSettings } from "./tabs/repositories-settings";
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
  commands: ATLAS_COMMANDS,
  PaletteSource: AtlasPaletteSource,
};
