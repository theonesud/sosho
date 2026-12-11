import { atlasPackage } from "./packages/atlas";
import { workflowPackage } from "./packages/workflow";
import type { ShellPackage } from "./shell/package";

export const packages: readonly ShellPackage[] = [workflowPackage, atlasPackage];
