import { showRun } from "./run";
import { three, usedExport } from "./three";

export const two = (): number => three() + usedExport() + showRun("a");
