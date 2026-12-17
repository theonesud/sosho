import { cleanName } from "./value-type";

export function workflowSlug(name: string): string {
  const slug = cleanName(name.trim().toLowerCase().replace(/\s+/g, "_"));
  return slug === "" ? "workflow" : slug.slice(0, 56);
}
