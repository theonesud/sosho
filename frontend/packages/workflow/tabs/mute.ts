import {
  defaultStorage,
  readFlag,
  STORAGE_PREFIX,
  type Store,
  writeFlag,
} from "../../../shell/lib/storage";

export const MUTE_KEY = `${STORAGE_PREFIX}mute`;

export const isMuted = (storage: Store = defaultStorage()): boolean => readFlag(MUTE_KEY, storage);
export const setMuted = (muted: boolean, storage: Store = defaultStorage()): void =>
  writeFlag(MUTE_KEY, muted, storage);
