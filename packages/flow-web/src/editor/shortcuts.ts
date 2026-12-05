export type Shortcut = "undo" | "redo" | "delete" | "escape" | "selectAll" | "duplicate";

export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export interface ShortcutContext {
  readonly editable: boolean;
  readonly typing: boolean;
  readonly form: boolean;
}

const TEXT_TARGET = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TEXT_TARGET) !== null;
}

const FORM_TARGET = "[data-no-pan], [role='listbox'], [role='menu'], [role='dialog']";

export function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(FORM_TARGET) !== null;
}

export function resolveShortcut(input: KeyInput, context: ShortcutContext): Shortcut | null {
  if (context.typing || context.form) return null;
  if (input.key === "Escape") return "escape";
  if (!context.editable || input.altKey) return null;
  const modifier = input.ctrlKey || input.metaKey;
  const letter = input.key.toLowerCase();
  if (modifier && letter === "z") return input.shiftKey ? "redo" : "undo";
  if (modifier && letter === "y" && !input.shiftKey) return "redo";
  if (modifier && !input.shiftKey && letter === "a") return "selectAll";
  if (modifier && !input.shiftKey && letter === "d") return "duplicate";
  if (!modifier && (input.key === "Delete" || input.key === "Backspace")) return "delete";
  return null;
}

export function clipboardAllowed(context: ShortcutContext): boolean {
  return context.editable && !context.typing;
}

const MAC_NAMES: Readonly<Record<string, string>> = { mod: "Cmd", alt: "Option" };
const OTHER_NAMES: Readonly<Record<string, string>> = { mod: "Ctrl", alt: "Alt" };
const PLAIN_NAMES: Readonly<Record<string, string>> = {
  delete: "Del",
  escape: "Esc",
  shift: "Shift",
  space: "Space",
};

export function isMacPlatform(
  platform: string = typeof navigator === "undefined" ? "" : navigator.platform,
): boolean {
  return /^(Mac|iPhone|iPad|iPod)/i.test(platform);
}

export function keyParts(keys: string, mac: boolean): readonly string[] {
  const names = mac ? MAC_NAMES : OTHER_NAMES;
  return keys.split("+").map((part) => {
    const lower = part.toLowerCase();
    return names[lower] ?? PLAIN_NAMES[lower] ?? (part.length === 1 ? part.toUpperCase() : part);
  });
}
