interface PromptEntry {
  readonly name: string;
  readonly text: string;
}

export function basedOnLabel(
  base: string | null,
  text: string,
  prompts: readonly PromptEntry[],
): string | null {
  if (base === null) return null;
  const found = prompts.find((prompt) => prompt.name === base);
  return found !== undefined && found.text !== text
    ? `based on: ${base} (changed)`
    : `based on: ${base}`;
}
