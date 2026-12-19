import { describe, expect, it } from "vitest";
import {
  breadcrumbSegments,
  canAddFolder,
  folderName,
  moveFocus,
  parentPath,
  pickTarget,
  startFolder,
} from "./folder-picker";

describe("breadcrumbSegments", () => {
  it("lists each folder of a path with its own full path", () => {
    expect(breadcrumbSegments("/home/sud/work")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "sud", path: "/home/sud" },
      { name: "work", path: "/home/sud/work" },
    ]);
  });

  it("returns only the root for the root and ignores a trailing slash", () => {
    expect(breadcrumbSegments("/")).toEqual([{ name: "/", path: "/" }]);
    expect(breadcrumbSegments("/a/")).toHaveLength(2);
  });
});

describe("folder navigation", () => {
  it("starts at the parent of the last added project, or at the root", () => {
    expect(startFolder("/home/sud/work/app")).toBe("/home/sud/work");
    expect(startFolder("/app")).toBe("/");
    expect(startFolder(null)).toBe("/");
    expect(parentPath("/")).toBeNull();
  });

  it("moves the focused row and stops at both ends", () => {
    expect(moveFocus("ArrowDown", 0, 3)).toBe(1);
    expect(moveFocus("ArrowDown", 2, 3)).toBe(2);
    expect(moveFocus("ArrowUp", 0, 3)).toBe(0);
    expect(moveFocus("End", 0, 3)).toBe(2);
    expect(moveFocus("Home", 2, 3)).toBe(0);
    expect(moveFocus("ArrowDown", 0, 0)).toBe(-1);
  });
});

describe("canAddFolder", () => {
  it("rejects the top folder and accepts any folder below it", () => {
    expect(canAddFolder("/")).toBe(false);
    expect(canAddFolder("/home")).toBe(true);
  });
});

describe("pickTarget", () => {
  it("adds the selected row, or the current folder when nothing is selected", () => {
    expect(pickTarget(null, "/home/sud")).toBe("/home/sud");
    expect(pickTarget("/home/sud/fitness-tracker", "/home/sud")).toBe("/home/sud/fitness-tracker");
    expect(canAddFolder(pickTarget(null, "/"))).toBe(false);
    expect(canAddFolder(pickTarget("/home", "/"))).toBe(true);
    expect(folderName("/home/sud/fitness-tracker")).toBe("fitness-tracker");
  });
});
