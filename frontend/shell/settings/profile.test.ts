import { describe, expect, it } from "vitest";
import {
  cleanProfileName,
  DEFAULT_PROFILE_NAME,
  initials,
  PROFILE_KEY,
  readProfileName,
  writeProfileName,
} from "./profile";
import { activePage, mergePages } from "./settings-model";
import { isMuted, MUTE_KEY, setMuted } from "./sound";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("profile name", () => {
  it("defaults, stores a cleaned name, and builds initials", () => {
    const store = memory();
    expect(readProfileName(store)).toBe(DEFAULT_PROFILE_NAME);
    expect(writeProfileName("  ada   lovelace ", store)).toBe("ada lovelace");
    expect(store.data.get(PROFILE_KEY)).toBe("ada lovelace");
    expect(readProfileName(store)).toBe("ada lovelace");
    expect(initials("ada lovelace")).toBe("AL");
    expect(initials("grace")).toBe("G");
    expect(initials("  ")).toBe("?");
    expect(writeProfileName("   ", store)).toBe(DEFAULT_PROFILE_NAME);
    expect(cleanProfileName("x".repeat(80))).toHaveLength(40);
    expect(readProfileName(null)).toBe(DEFAULT_PROFILE_NAME);
  });
});

describe("sound preference", () => {
  it("stores the mute flag under the same key as before", () => {
    const store = memory();
    expect(isMuted(store)).toBe(false);
    setMuted(true, store);
    expect(store.data.get(MUTE_KEY)).toBe("1");
    expect(isMuted(store)).toBe(true);
    setMuted(false, store);
    expect(isMuted(store)).toBe(false);
  });
});

const Page = () => null;

describe("settings pages", () => {
  it("puts General first, Shortcuts last, and drops duplicate ids", () => {
    const general = { id: "general", label: "General", Page };
    const shortcuts = { id: "shortcuts", label: "Shortcuts", Page };
    const repos = { id: "repos", label: "Repositories", Page };
    const pages = mergePages(general, [repos, { ...repos }, { ...general }], shortcuts);
    expect(pages.map((page) => page.id)).toEqual(["general", "repos", "shortcuts"]);
    expect(activePage(pages, "repos")?.label).toBe("Repositories");
    expect(activePage(pages, "missing")?.id).toBe("general");
    expect(activePage([], "x")).toBeNull();
  });
});
