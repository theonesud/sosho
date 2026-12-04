import { cleanName } from "./model/value-type";

const MAX_ATTEMPTS = 50;

export function workflowSlug(name: string): string {
  const slug = cleanName(name.trim().toLowerCase().replace(/\s+/g, "_"));
  return slug === "" ? "workflow" : slug.slice(0, 56);
}

export function* slugCandidates(name: string): Generator<string> {
  const base = workflowSlug(name);
  yield base;
  for (let at = 2; at <= MAX_ATTEMPTS; at += 1) yield `${base}_${at}`;
}
