import type { ComponentType } from "react";

export interface SettingsPage {
  readonly id: string;
  readonly label: string;
  readonly Page: ComponentType;
}

export interface SettingsContribution {
  readonly settingsPages?: readonly SettingsPage[];
}
