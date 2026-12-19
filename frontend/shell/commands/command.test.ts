import { describe, expect, it } from "vitest";
import {
  type CommandView,
  commandsFor,
  groupItems,
  type KeyInput,
  keyMatches,
  paletteCommands,
} from "./command";
import { createCommandRegistry } from "./registry";

const press = (key: string, extra: Partial<KeyInput> = {}): KeyInput => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

const view = (id: string, section: string, extra: Partial<CommandView> = {}): CommandView => ({
  id,
  label: id,
  keys: [],
  section,
  runner: null,
  ...extra,
});

describe("key parsing", () => {
  it("treats mod as Ctrl or Meta and needs the exact modifiers", () => {
    expect(keyMatches("mod+k", press("k", { ctrlKey: true }))).toBe(true);
    expect(keyMatches("mod+k", press("K", { metaKey: true }))).toBe(true);
    expect(keyMatches("mod+k", press("k"))).toBe(false);
    expect(keyMatches("mod+k", press("k", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(keyMatches("alt+1", press("1", { altKey: true }))).toBe(true);
    expect(keyMatches("alt+1", press("1", { altKey: true, shiftKey: true }))).toBe(false);
  });

  it("needs Shift only when the spec has it, except for symbol keys", () => {
    expect(keyMatches("mod+shift+z", press("Z", { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(keyMatches("mod+z", press("Z", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(keyMatches("?", press("?", { shiftKey: true }))).toBe(true);
    expect(keyMatches("escape", press("Escape"))).toBe(true);
    expect(keyMatches("arrowleft", press("ArrowLeft"))).toBe(true);
    expect(keyMatches("mod+\\", press("\\", { metaKey: true }))).toBe(true);
  });
});

describe("command lists", () => {
  it("shows global commands and the section commands, and hides edit commands in read-only mode", () => {
    const all = [
      view("open", "global"),
      view("save", "workflow", { scope: "edit" }),
      view("tidy", "atlas"),
    ];
    expect(commandsFor(all, "workflow").map((c) => c.id)).toEqual(["open", "save"]);
    expect(commandsFor(all, "workflow", true).map((c) => c.id)).toEqual(["open"]);
    expect(commandsFor(all, "atlas").map((c) => c.id)).toEqual(["open", "tidy"]);
  });

  it("offers only commands that have an enabled runner in the command box", () => {
    const run = { run: () => undefined };
    const all = [
      view("a", "global", { runner: run }),
      view("b", "global"),
      view("c", "global", { runner: { run: () => undefined, enabled: () => false } }),
    ];
    expect(paletteCommands(all, null).map((c) => c.id)).toEqual(["a"]);
  });

  it("groups search items in first-seen order and drops duplicate ids", () => {
    const item = (id: string, group: string) => ({ id, label: id, group, run: () => undefined });
    const groups = groupItems([
      item("w1", "Workflows"),
      item("r1", "Runs"),
      item("w2", "Workflows"),
      item("w1", "Workflows"),
    ]);
    expect(groups.map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([
      ["Workflows", ["w1", "w2"]],
      ["Runs", ["r1"]],
    ]);
  });
});

describe("command registry", () => {
  const defs = [
    { id: "undo", label: "Undo", keys: ["mod+z"], section: "workflow" },
    { id: "zoom", label: "Zoom in", keys: ["mod+="], section: "global" },
  ];

  it("uses the newest runner and falls back to the older one when it leaves", () => {
    const registry = createCommandRegistry();
    registry.setCommands(defs);
    const out: string[] = [];
    const first = registry.register({ undo: { run: () => out.push("first") } });
    const second = registry.register({ undo: { run: () => out.push("second") } });
    registry.run("undo");
    second();
    registry.run("undo");
    first();
    expect(registry.run("undo")).toBe(false);
    expect(out).toEqual(["second", "first"]);
  });

  it("lists commands with their runner and skips a disabled one", () => {
    const registry = createCommandRegistry();
    registry.setCommands(defs);
    expect(registry.list().map((c) => c.runner)).toEqual([null, null]);
    registry.register({ zoom: { run: () => undefined, enabled: () => false } });
    expect(registry.list()[1]?.runner).not.toBeNull();
    expect(registry.run("zoom")).toBe(false);
  });

  it("joins the search items of all sources", () => {
    const registry = createCommandRegistry();
    const item = (id: string) => ({ id, label: id, group: "g", run: () => undefined });
    registry.setItems("a", [item("1")]);
    registry.setItems("b", [item("2")]);
    registry.setItems("a", []);
    expect(registry.items().map((i) => i.id)).toEqual(["2"]);
  });
});
