import { describe, expect, it } from "vitest";
import { isMacPlatform, keyParts } from "./keys";

describe("key labels", () => {
  it("shows the command symbol on macOS and Ctrl elsewhere", () => {
    expect(keyParts("mod+shift+z", true)).toEqual(["⌘", "Shift", "Z"]);
    expect(keyParts("mod+shift+z", false)).toEqual(["Ctrl", "Shift", "Z"]);
    expect(keyParts("delete", true)).toEqual(["Del"]);
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
  });
});
