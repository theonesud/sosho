export type FieldProblems = ReadonlyMap<string, ReadonlyMap<string, string>>;

export const NO_PROBLEMS: FieldProblems = new Map();

const PREFIX = "Fix the invalid field";

export const FIELD_PROBLEM_MESSAGE = `${PREFIX} before you save or run.`;

export const isBlockMessage = (text: string): boolean => text.startsWith(PREFIX);

export function setProblem(
  problems: FieldProblems,
  nodeId: string,
  path: string,
  message: string | null,
): FieldProblems {
  const own = problems.get(nodeId);
  if (own?.get(path) === (message ?? undefined)) return problems;
  const fields = new Map(own);
  if (message === null) fields.delete(path);
  else fields.set(path, message);
  const next = new Map(problems);
  if (fields.size === 0) next.delete(nodeId);
  else next.set(nodeId, fields);
  return next.size === 0 ? NO_PROBLEMS : next;
}

export function keepNodes(problems: FieldProblems, live: ReadonlySet<string>): FieldProblems {
  const kept = [...problems].filter(([nodeId]) => live.has(nodeId));
  if (kept.length === problems.size) return problems;
  return kept.length === 0 ? NO_PROBLEMS : new Map(kept);
}

export const hasProblems = (problems: FieldProblems): boolean => problems.size > 0;

const NAME_CAP = 3;

export function blockMessage(
  problems: FieldProblems,
  names: readonly string[] = [],
): string | null {
  if (!hasProblems(problems)) return null;
  if (names.length === 0) return FIELD_PROBLEM_MESSAGE;
  const shown = names.slice(0, NAME_CAP).join(", ");
  const more = names.length - NAME_CAP;
  const list = more > 0 ? `${shown} and ${more} more` : shown;
  return `${PREFIX} in ${list} before you save or run.`;
}

export function liveBlockText(stored: string | null, blocked: string | null): string | null {
  if (stored === null || !isBlockMessage(stored)) return stored;
  return blocked;
}
