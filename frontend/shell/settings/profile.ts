import { defaultStorage, STORAGE_PREFIX, type Store } from "../lib/storage";

export const PROFILE_KEY = `${STORAGE_PREFIX}profile.name`;
export const DEFAULT_PROFILE_NAME = "You";
export const MAX_PROFILE_NAME = 40;

export function cleanProfileName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_PROFILE_NAME);
}

export function readProfileName(storage: Store = defaultStorage()): string {
  try {
    const stored = cleanProfileName(storage?.getItem(PROFILE_KEY) ?? "");
    return stored === "" ? DEFAULT_PROFILE_NAME : stored;
  } catch {
    return DEFAULT_PROFILE_NAME;
  }
}

export function writeProfileName(raw: string, storage: Store = defaultStorage()): string {
  const name = cleanProfileName(raw);
  const next = name === "" ? DEFAULT_PROFILE_NAME : name;
  try {
    storage?.setItem(PROFILE_KEY, next);
  } catch {
    return next;
  }
  return next;
}

const firstLetter = (word: string | undefined): string =>
  word === undefined ? "" : (Array.from(word)[0]?.toUpperCase() ?? "");

export function initials(name: string): string {
  const words = cleanProfileName(name).split(" ").filter(Boolean);
  const letters = firstLetter(words[0]) + (words.length > 1 ? firstLetter(words.at(-1)) : "");
  return letters === "" ? "?" : letters;
}

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeProfile(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function saveProfileName(raw: string): void {
  writeProfileName(raw);
  for (const listener of listeners) listener();
}
