import { expect, it } from "vitest";
import { inputState } from "./input-state";

it("takes the backend state first and falls back to local facts", () => {
  expect(inputState({ source: "missing", wired: true, typed: false })).toBe("missing");
  expect(inputState({ source: undefined, wired: true, typed: true })).toBe("wired");
  expect(inputState({ source: undefined, wired: false, typed: true })).toBe("typed");
  expect(inputState({ source: undefined, wired: false, typed: false })).toBeUndefined();
});
