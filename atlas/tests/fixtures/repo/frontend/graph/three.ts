import { one } from "./one";

export const three = (): number => (one.length > 0 ? 1 : 2);

export const usedExport = (): number => 1;

export const unusedExport = (): number => usedExport() + 1;
