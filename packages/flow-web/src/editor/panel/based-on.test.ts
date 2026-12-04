import { expect, test } from "vitest";
import { basedOnLabel } from "./based-on";

const prompts = [{ name: "Writer", text: "Write well." }];

test("the label shows the three states of the prompt source", () => {
  expect(basedOnLabel("Writer", "Write well.", prompts)).toBe("based on: Writer");
  expect(basedOnLabel("Writer", "Write badly.", prompts)).toBe("based on: Writer (changed)");
  expect(basedOnLabel("Gone", "Any text.", prompts)).toBe("based on: Gone");
  expect(basedOnLabel(null, "Write well.", prompts)).toBeNull();
});
