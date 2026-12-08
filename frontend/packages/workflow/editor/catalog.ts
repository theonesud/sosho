import { createContext, useContext } from "react";
import type { LibraryItem, Role, Skill, Tool, WorkflowSummary } from "../model/schema/workflow";

export interface CatalogData {
  readonly roles: readonly Role[];
  readonly skills: readonly Skill[];
  readonly tools: readonly Tool[];
  readonly library: readonly LibraryItem[];
  readonly workflows: readonly WorkflowSummary[];
}

export interface Catalog extends CatalogData {
  readonly refreshLibrary: () => Promise<void>;
}

export const CatalogContext = createContext<Catalog | null>(null);

export function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (catalog === null) throw new Error("The catalog is not loaded.");
  return catalog;
}

export function nodeRoles(roles: readonly Role[]): readonly Role[] {
  return roles.filter((role) => role.node);
}

export function libraryLabel(item: LibraryItem): string {
  if (item.id.startsWith("code:")) return item.description || item.id.slice("code:".length);
  return item.id.replaceAll("_", " ");
}
