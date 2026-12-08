import { expect, it } from "vitest";
import { labelVisible, NOTHING_HOVERED } from "./label-visibility";

const base = { id: "a>b", fromPath: "a", toPath: "b", selected: false };

it("shows a wire label only on hover of the wire or an end node, or when selected", () => {
  expect(labelVisible({ ...base, hovered: NOTHING_HOVERED })).toBe(false);
  expect(labelVisible({ ...base, hovered: { wire: "a>b", node: null } })).toBe(true);
  expect(labelVisible({ ...base, hovered: { wire: "x>y", node: null } })).toBe(false);
  expect(labelVisible({ ...base, hovered: { wire: null, node: "a" } })).toBe(true);
  expect(labelVisible({ ...base, hovered: { wire: null, node: "b" } })).toBe(true);
  expect(labelVisible({ ...base, hovered: { wire: null, node: "c" } })).toBe(false);
  expect(labelVisible({ ...base, selected: true, hovered: NOTHING_HOVERED })).toBe(true);
});
