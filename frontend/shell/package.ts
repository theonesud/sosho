import type { ComponentType, ReactNode } from "react";
import type { Command } from "./commands/command";
import type { SettingsPage } from "./settings/types";
import type { IconName } from "./ui/primitives";

export interface RouteBase {
  readonly kind: string;
  readonly [field: string]: unknown;
}

export interface RouteCodec {
  readonly home: RouteBase;
  readonly homeLabel: string;
  readonly parse: (pathname: string, search: string) => RouteBase | null;
  readonly format: (route: RouteBase) => string | null;
}

export interface SidebarTab {
  readonly id: string;
  readonly label: string;
  readonly Badge?: ComponentType;
  readonly Rail?: ComponentType;
  readonly Pane: ComponentType<{ readonly active: boolean }>;
  readonly activeFor?: (route: RouteBase) => boolean;
}

export interface SectionDef {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
}

export interface ScreenDef {
  readonly id: string;
  readonly matches: (route: RouteBase) => boolean;
  readonly Screen: ComponentType<{ readonly route: RouteBase }>;
}

export interface ShellPackage {
  readonly id: string;
  readonly section: SectionDef;
  readonly tabs: readonly SidebarTab[];
  readonly screens: readonly ScreenDef[];
  readonly routes: RouteCodec;
  readonly Provider?: ComponentType<{ readonly children: ReactNode }>;
  readonly settingsPages?: readonly SettingsPage[];
  readonly commands?: readonly Command[];
  readonly PaletteSource?: ComponentType;
}
