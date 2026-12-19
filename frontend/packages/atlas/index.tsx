import type { ShellPackage } from "../../shell/package";
import { atlasRoutes, isAtlasRoute } from "./model/route";
import { AtlasProvider } from "./tabs/atlas-context";
import { AtlasPane } from "./tabs/panel";
import { AtlasScreen } from "./view/atlas-screen";
import "./styles/atlas.css";
import "./styles/atlas-inspector.css";
import "./styles/atlas-snapshots.css";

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
  Provider: AtlasProvider,
};
