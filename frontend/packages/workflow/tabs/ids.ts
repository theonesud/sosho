import { workflowSlug } from "../model/slug";

const MAX_ATTEMPTS = 50;

export function* freeIds(base: string, taken: ReadonlySet<string>): Generator<string> {
  const root = workflowSlug(base);
  for (let at = 1; at <= MAX_ATTEMPTS; at += 1) {
    const candidate = at === 1 ? root : `${root}_${at}`;
    if (!taken.has(candidate)) yield candidate;
  }
}

export const duplicateName = (name: string): string => `${name} copy`.slice(0, 200);

export function nextAfterDelete(
  items: readonly { readonly id: string }[],
  deletedId: string,
): string | null {
  const at = items.findIndex((item) => item.id === deletedId);
  if (at < 0) return null;
  return (items[at + 1] ?? items[at - 1])?.id ?? null;
}

export const ACTIVE_RUN_TEXT =
  "This workflow has an active run. Cancel the run, then delete the workflow.";

export function latestOfList(
  items: readonly { readonly id: string; readonly created_at: string }[],
): string | null {
  let best: { readonly id: string; readonly created_at: string } | null = null;
  for (const item of items) {
    if (best === null || item.created_at > best.created_at) best = item;
  }
  return best?.id ?? null;
}
