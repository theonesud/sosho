import { workflowPackage } from "./packages/workflow";
import type { ShellPackage } from "./shell/package";

export const packages: readonly ShellPackage[] = [workflowPackage];
